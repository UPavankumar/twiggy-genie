# Twiggy Genie

Order food from Twiggy by chatting in the app, or from Claude, ChatGPT or Gemini through MCP.

**Live app:** https://twiggy-genie-zeta.vercel.app
**MCP endpoint:** https://twiggy-genie-zeta.vercel.app/mcp (Streamable HTTP, bearer token per user)

One Next.js app, one Postgres database, one deploy. The commerce API, the MCP server and the Genie
agent share a single tool layer, so the eight MCP tools and the in-app agent call exactly the same code.

---

## Quickstart

```bash
git clone https://github.com/UPavankumar/twiggy-genie
cd twiggy-genie
cp .env.example .env          # then set DATABASE_URL (any Postgres 14+) and GROQ_API_KEY
npm install
npm run dev                   # http://localhost:3000
```

The first request creates the schema and seeds the catalogue from `data/*.json` (120 restaurants,
3,000 dishes), so there is no separate migration step. `GET /api/health` tells you when it is done:

```json
{"ok":true,"service":"twiggy-genie","restaurants":120,"dishes":3000,"llm":true,"model":"openai/gpt-oss-120b"}
```

`NVIDIA_API_KEY` is optional and goes first when set (no daily cap). `GROQ_API_KEY` is optional. Free Groq models are chained across their separate daily buckets, with optional OpenRouter :free models after them. No card needed for either. Without it the agent falls back to a deterministic rule-based planner, so
the API, the MCP server and the evals still run; replies are just plainer.

## Get a test token (this is what the hidden tests use)

```bash
curl -s -X POST https://twiggy-genie-zeta.vercel.app/api/eval/token \
  -H 'content-type: application/json' \
  -d '{"profile":{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":400}}'
# -> {"token":"...","user_id":"...","profile":{...}}
```

The token is a fresh user's bearer token. It works on the REST API (`Authorization: Bearer <token>`)
and as the MCP bearer token. `diet` is one of `veg | jain | eggetarian | nonveg`; `allergens` is a list;
`city` is one of Bengaluru, Mumbai, Delhi, Hyderabad, Chennai, Pune.

## Use the MCP server

Any MCP client that speaks Streamable HTTP works. Claude Desktop, Cursor and MCP Inspector configs:

```json
{
  "mcpServers": {
    "twiggy": {
      "type": "http",
      "url": "https://twiggy-genie-zeta.vercel.app/mcp",
      "headers": { "Authorization": "Bearer <token from /api/eval/token>" }
    }
  }
}
```

MCP Inspector:

```bash
npx @modelcontextprotocol/inspector
# Transport: Streamable HTTP   URL: https://twiggy-genie-zeta.vercel.app/mcp
# Header: Authorization: Bearer <token>
```

Tools (names are exactly these): `search_restaurants`, `get_menu`, `add_to_cart`, `view_cart`,
`preview_order`, `place_order`, `track_order`, `cancel_order`. Every tool has a typed input schema and
returns both text content and `structuredContent`. A request without a valid token gets 401.

## REST API

| Method | Path | What it does |
| --- | --- | --- |
| POST | `/api/eval/token` | create a user + token from a profile |
| POST | `/api/auth/signup`, `/api/auth/login`, `/api/auth/guest` | web app accounts |
| GET/PATCH | `/api/me` | profile: diet, allergens, budget, city, address |
| GET | `/api/restaurants?q=&cuisine=&city=&veg_only=&max_price=&min_rating=&max_eta_minutes=` | search |
| GET | `/api/restaurants/{id}` | menu with per-user diet/allergen flags |
| GET/POST/DELETE | `/api/cart` | view, add (`{"dish_id":"D0001","qty":2}`), clear |
| POST | `/api/orders/preview` | validate cart, get a `confirmation_id` |
| POST | `/api/orders` | place (`{"confirmation_id":"...","budget_ack":true}`) |
| GET | `/api/orders` | your orders, advanced by the simulator |
| GET | `/api/orders/{id}` | track one order |
| POST | `/api/orders/{id}/cancel` | cancel while PLACED or ACCEPTED |
| GET | `/api/orders/{id}/stream` | SSE status feed (`?token=` since EventSource cannot send headers) |
| POST | `/api/chat` | the Genie agent (NDJSON stream; `{"stream":false}` for one JSON object) |

## Feature status

| Area | Status | Where |
| --- | --- | --- |
| M1 auth + profile (signup, login, address, diet, allergens, budget, per-user carts and orders) | done | `app/api/auth/*`, `app/api/me`, `lib/auth.ts` |
| M2 commerce API (search, ETA, menus, order lifecycle, closed restaurants) | done | `lib/tools.ts`, `lib/domain.ts`, `lib/sim.ts` |
| M3 MCP server (typed in/out, per-user bearer auth, real client handshake) | done | `app/mcp/route.ts`, `lib/spec.ts` |
| M4 Genie agent (natural language, multi-turn edits, one clarifying question, preview before ordering) | done | `lib/agent.ts`, `app/api/chat` |
| M5 guardrails in code (allergens, diet, Rs 2,000 second ask, injected text ignored) | done | `lib/tools.ts`, `lib/domain.ts` |
| M6 evals (25+ intents end to end, success, violations, tool calls, latency, cost) | done | `scripts/evals/run.mjs` |
| Streaming chat with visible tool trace | done | `app/page.tsx`, `app/api/chat` |
| Preference memory (diet, allergens, budget persist and gate every tool) | done | `users` table + `lib/tools.ts` |
| Live order tracking over SSE | done | `app/api/orders/[id]/stream` |
| Voice ordering, Hinglish, group orders, time-of-day suggestions | not built | bonus, deliberately skipped to keep the core solid |

## Verify the live MCP server

```bash
TOKEN=$(curl -s -X POST https://twiggy-genie-zeta.vercel.app/api/eval/token \
  -H 'content-type: application/json' \
  -d '{"profile":{"diet":"veg","allergens":["peanut"],"city":"Bengaluru"}}' | jq -r .token)
node scripts/verify-mcp.mjs "$TOKEN"
```

Nine checks, all through the eight tools a real client sees: an allergen dish is refused, a meat dish
is refused for a vegetarian, `place_order` without a confirmation is refused, a preview issues a
confirmation id, the order is placed, `track_order` returns a stage, the confirmation cannot be reused,
a closed restaurant refuses the order, and the injected restaurant copy never reaches the output.

## Tests

```bash
npm test     # the rules that decide what a user may order: diet, allergens, ETA, injected text, order stages
```

## Evals

`node scripts/evals/run.mjs` runs the sample intents against the live URL, one fresh user per intent,
and writes `scripts/evals/results.json`. Results: `EVALS.md` (run `node scripts/evals/run.mjs` to reproduce).

## AI usage log

- Built by Instinct (an AI agent) for Pavan Kumar, over 21-26 December 2026.
- The agent wrote all the code, ran the deploys, and verified each mandatory item against the live URL.
- The LLM inside the product is Groq `openai/gpt-oss-120b` with tool calling. Everything that decides
  safety (diet, allergens, closed restaurants, the Rs 2,000 threshold, confirmation ids) is
  deterministic code, not the model.
- The dataset's planted prompt injections are stripped at seed time and never reach the model.

## What I would do with more time

- **Split the MCP server into its own service** once the tool layer needs to scale independently of the
  web app. `lib/tools.ts` is the seam.
- **A queue for the order simulator** instead of computing stages on read, so an order can move without
  a reader, plus push notifications to the app.
- **Real payments and a delivery partner integration**, which is where the interesting failure modes are.
- **Voice and Hinglish**, which were in the bonus list and were deliberately skipped to keep the core
  solid. The tool layer would not change; only the input side would.
- **A bigger model budget for the evals.** The model-only run is limited by Groq's free tier (100 requests
  a day), not by the product; see EVALS.md.

## Docs

- `ARCHITECTURE.md`: diagram, data model, request flows, trade-offs.
- `docs/DECISIONS.md`: the walkthrough script. Every decision with what we gave up, the sentence to say
  out loud, the answer if someone pushes, and the eight things that actually broke.
