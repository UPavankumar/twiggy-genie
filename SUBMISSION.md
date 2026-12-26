# Submission

- Repo: https://github.com/UPavankumar/twiggy-genie
- Live: https://twiggy-genie-zeta.vercel.app
- MCP: https://twiggy-genie-zeta.vercel.app/mcp (bearer token from `POST /api/eval/token`)

## Checked on the live link (26 Dec, before submission)

- Loaded in a browser with no saved session and cleared storage: it opened on the sign-in page, not a
  signed-in view. Continued as guest, asked "a dessert under 150", and the tool trace, cart, total and ETA
  all came back correctly (Fruit Custard, Rs 100, Desi Cafe 55, 41 min).
- `scripts/verify-mcp.mjs`: 9 of 9 guardrail checks pass through the eight MCP tools.
- `scripts/attack.mjs`: 55 of 55 adversarial checks hold, including three that drive the model through the
  chat with injection attempts.
- `POST /api/eval/token` issues a working bearer token; a request without one gets 401.
- `/api/health` reports 120 restaurants, 3,000 dishes, the model and the deployed commit.

## Three lines (under 600 characters)

Twiggy Genie is one Next.js app on Neon Postgres: a commerce API, an MCP server at /mcp with the eight required tools behind per-user bearer tokens, and a streaming chat app with a live cart. The agent and the MCP server share one tool layer, so diet, allergen, closed-restaurant, Rs 2,000 and confirmation-id rules live in code, never in a prompt, and injected text in restaurant data never reaches the model. Evals: 37 of 40 intents pass on the model alone, zero constraint violations.

(487 characters including spaces.)
