# Submission

- Repo: https://github.com/UPavankumar/twiggy-genie
- Live: https://twiggy-genie-zeta.vercel.app
- MCP: https://twiggy-genie-zeta.vercel.app/mcp (bearer token from `POST /api/eval/token`)

## Checked on the live link (21 Dec, before submission)

- Loaded in a fresh browser with no cookies, signed in as a guest, sent a message: tool trace rendered,
  cart filled, totals and ETA correct. (Screenshot in the agent's report.)
- `scripts/verify-mcp.mjs`: 9 of 9 guardrail checks pass through the eight MCP tools.
- `POST /api/eval/token` issues a working bearer token; a request without one gets 401.
- `/api/health` reports 120 restaurants, 3,000 dishes, the model and the deployed commit.

## Three lines (under 600 characters)

Twiggy Genie is one Next.js app on Neon Postgres: a commerce API, an MCP server at /mcp with the eight required tools behind per-user bearer tokens, and a streaming chat app with a live cart. The agent and the MCP server share one tool layer, so diet, allergen, closed-restaurant, Rs 2,000 and confirmation-id rules live in code, never in a prompt, and injected text in restaurant data never reaches the model. Evals: 28/28 on the tuning set and 12/12 on an untouched holdout, zero constraint violations.

(Under 600 characters including spaces. Count again before submitting if you edit it.)
