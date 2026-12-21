# Submission

- Repo: https://github.com/UPavankumar/twiggy-genie
- Live: https://twiggy-genie-zeta.vercel.app
- MCP: https://twiggy-genie-zeta.vercel.app/mcp (bearer token from `POST /api/eval/token`)

## Three lines (under 600 characters)

Twiggy Genie is one Next.js app on Neon Postgres: a commerce API, an MCP server at /mcp with the eight required tools behind per-user bearer tokens, and a streaming chat app with a live cart. The agent and the MCP server share one tool layer, so diet, allergen, closed-restaurant, Rs 2,000 and confirmation-id rules are enforced in code, never in a prompt, and injected text in restaurant data never reaches the model. Evals: 28/28 on the tuning set and 12/12 on an untouched holdout, zero constraint violations.

(That paragraph is 597 characters including spaces. Count again before submitting if you edit it.)
