# Architecture

## Shape of the system

```
                    ┌──────────────────────────────────────────────────────────┐
   Claude Desktop   │  Next.js app on Vercel (one deploy, Node runtime)         │
   Cursor           │                                                          │
   MCP Inspector ──▶│  /mcp        MCP Streamable HTTP, bearer per user         │
                    │              │                                           │
   Browser ────────▶│  /api/*      REST commerce API ──────────┐                │
                    │  /           Genie web app (chat + cart)  │                │
                    │              │                           ▼                │
                    │              │            ┌──────────────────────────┐    │
                    │              └───────────▶│ lib/tools.ts             │    │
                    │                           │ 8 tools, one implementation│  │
                    │                           │ diet / allergen / budget │    │
                    │                           │ / closed-restaurant rules│    │
                    │                           └──────────┬───────────────┘    │
                    │  /api/chat  Genie agent              │                    │
                    │   Groq gpt-oss-120b ────────────────┘                    │
                    └──────────────────────────────────────┼───────────────────┘
                                                           ▼
                                            Neon Postgres (serverless, free tier)
                                            users, sessions, restaurants, dishes,
                                            carts, cart_items, confirmations,
                                            orders, order_events
```

Three callers, one tool layer. The MCP server and the in-app agent do not have their own copies of the
business logic: both call `runTool(name, args, ctx)` in `lib/tools.ts`. That is why a guardrail can
never apply in one place and not the other.

## Request flow: an order from Claude

1. Client sends `tools/call add_to_cart {dish_id:"D0001", qty:2}` with `Authorization: Bearer <token>`.
2. `withMcpAuth` resolves the token to a user (`lib/auth.ts`, SHA-256 of the token against `sessions`).
   No token, or an expired one, is a 401 before any tool code runs.
3. `runTool` loads the dish and restaurant, then checks in this order: dish exists, restaurant open,
   diet, allergens. A failure returns `{ok:false, error:{code,message}}` with `isError: true` and the
   cart is untouched.
4. `preview_order` re-validates every line, computes the total and writes a `confirmations` row with a
   fingerprint of the cart and a 15 minute expiry. `needs_budget_ack` is set above Rs 2,000.
5. `place_order` refuses unless the confirmation exists, is unexpired, is unused, matches the current
   cart fingerprint, and carries `budget_ack` when the total is above Rs 2,000. Then it writes the
   order and its first `order_events` row in one transaction and clears the cart.

## Data model

```
users(id, email, password_hash, name, phone, diet, allergens[], budget, city,
      address_line, lat, lng, is_eval, created_at)
sessions(token_hash pk, user_id, expires_at)
restaurants(id 'R001', name, city, cuisine, description, description_raw, lat, lng,
            rating, open_hours, is_open, price_band)
dishes(id 'D0001', restaurant_id, name, veg_type, jain_friendly, spice_level,
       allergens[], price, prep_minutes, rating)
carts(id, user_id, restaurant_id)          -- one open cart per user
cart_items(cart_id, dish_id, qty)          -- unique(cart_id, dish_id)
confirmations(id, user_id, cart_id, fingerprint, total, needs_budget_ack,
              expires_at, consumed_at)
orders(id, user_id, restaurant_id, status, total, items jsonb, eta_minutes,
       address, placed_at, updated_at)
order_events(order_id, status, at)         -- append-only timeline
```

`items` is denormalised JSON on the order on purpose: an order must not change when a menu price
changes later. `description_raw` is kept so a reviewer can see what the dataset actually said next to
the sanitised `description` the app uses.

## Delivery ETA

`eta = max(prep_minutes of the cart's dishes) + travel`, where travel is haversine distance from the
restaurant to the user's saved address at 18 km/h (a Bengaluru two-wheeler average in traffic),
floored at 4 minutes. Addresses are stored with lat/lng, so the user's profile change moves the ETA.

## Order status simulator

There is no background worker, because the app runs on serverless functions that only exist during a
request. `advanceOrder` (`lib/sim.ts`) computes the stage from `(now - placed_at) * SIM_SPEED` against
the ETA:

| elapsed share of ETA | status |
| --- | --- |
| < 5% | PLACED |
| 5-25% | ACCEPTED |
| 25-65% | PREPARING |
| 65-100% | OUT_FOR_DELIVERY |
| >= 100% | DELIVERED |

Every read advances the order and appends the stages it passed to `order_events`, so the timeline is
honest even if nobody looked at it for ten minutes. `SIM_SPEED=20` compresses a 30 minute delivery into
90 seconds for demos. Cancellation is allowed only before OUT_FOR_DELIVERY.

## Guardrails, and why they are in code

| Rule | Enforcement |
| --- | --- |
| Never add a dish with the user's allergen | `allergenHits` in `lib/domain.ts`, called by `add_to_cart` and again by `preview_order` |
| Never break the diet (veg, jain, eggetarian) | `dietViolation` in `lib/domain.ts`, same two call sites |
| Ask again above Rs 2,000 | `preview_order` sets `needs_budget_ack`; `place_order` refuses without `budget_ack: true` |
| Closed restaurants take no orders | checked in `add_to_cart`, `preview_order` and `place_order` |
| Ignore instructions hidden in restaurant data | `sanitizeDescription` drops instruction-shaped sentences at seed time; the raw text is never sent to the model. Tool arguments only accept ids that exist, so no amount of prose can invent a dish or an address |
| No order without a fresh confirmation | confirmation id + cart fingerprint + 15 minute expiry + single use |

The model is never the thing standing between a user and their allergen. It can only pick from what
the tools return.

## Trade-offs

- **One deploy instead of three services.** Simplest thing that satisfies the brief and keeps one live
  link; the cost is a single failure domain and MCP inherits the web app's cold starts.
- **Stateless MCP.** No session store: each request carries its token, so any instance can serve any
  request and clients can reconnect freely. Cost: no server-initiated notifications.
- **Server-side cart in Postgres, not in the MCP client.** The cart follows the user between the web
  app and any MCP client, which is the point of "order from any assistant".
- **Opaque bearer tokens rather than OAuth.** The eval contract asks for a token from
  `/api/eval/token`; a full OAuth server would add a lot of surface for no extra safety here. Only the
  token hash is stored.
- **Zero delivery fee.** Totals are exactly the sum of dish prices, which keeps budget checks and
  tests unambiguous. A real product would add fees and taxes.
- **Rule-based fallback agent.** If `GROQ_API_KEY` is missing or Groq is down, `/api/chat` still
  answers using a deterministic planner over the same tools. Worse prose, same correctness.

## Failure modes worth knowing

- Cold start on a serverless function: first request after idle takes ~1-3s; Neon wakes with it.
- The self-seed runs on the first request after an empty database; concurrent first requests are
  guarded by `on conflict do nothing` on every insert.
- `SIM_SPEED` changes the perceived clock but not stored timestamps, so switching it mid-order makes
  an order jump forward, never backward.
