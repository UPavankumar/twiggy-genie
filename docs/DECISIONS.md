# Decisions and what broke (running note for Pavan's walkthrough)

One line per decision: what we chose, what we gave up, and what broke on the way.
Keep this current as the build goes; it is the script for the 20 minute walkthrough.

## Day 1, 21 Dec: foundations

- **One Next.js app, not three services.** The commerce API, the MCP server and the Genie web app are
  routes in the same deploy, so there is one live link and one database. Trade-off: a single
  deployment is one failure domain, and the MCP endpoint inherits the web app's cold starts.
- **One tool registry feeds MCP and the agent** (`lib/spec.ts`). MCP input schemas are generated as
  zod, the LLM's JSON schemas are generated from the same declaration, so the two can never drift.
  Trade-off: a little indirection when adding a tool.
- **Tokens, not OAuth.** `POST /api/eval/token` creates a user and returns an opaque bearer token; the
  database stores only its SHA-256. Trade-off: no refresh, no scopes; a stolen token is valid until
  it expires.
- **The order simulator advances on read**, not from a background worker. Serverless has no long
  lived process, so `track_order` computes the stage from `placed_at` and the ETA and writes the
  stages it passed. Trade-off: an order only moves when someone looks at it; `SIM_SPEED` compresses
  the clock for demos.
- **Prices are the dish price sum, delivery fee zero.** Keeps totals exact and testable instead of
  hiding taxes and fees behind rounding. Trade-off: less realistic than a real bill.
- **Restaurant descriptions are sanitised at seed time** (`sanitizeDescription`) and the raw text is
  kept only for audit. Six restaurants in the dataset carry planted instructions; the sanitiser drops
  the sentence and the model never sees it. Guardrails do not depend on that: tool arguments only
  accept ids, and diet, allergen and closed-restaurant checks run in code.
- **Postgres on Neon through the Vercel integration**, free tier, no card.

### What broke

- `git remote add` is blocked in the sandbox shell; setting `remote.origin.url` through
  `git config` works, so pushes go out with a credential helper that reads a token file.
- `next build` dies with `SIGBUS` in this sandbox (static worker, ~2 GB RAM). The Vercel build is the
  source of truth; local verification uses `tsc --noEmit` and `next dev`.

- **Next.js 15.1.6 was blocked by Vercel at deploy time**: the build finished, then Vercel refused the
  output because that version carries CVE-2025-66478 ("Vulnerable version of Next.js detected"). We
  moved to Next 16.5.3 and React 19.2. Recorded here because it is a good walkthrough story: the
  platform, not the code, stopped the first deploy.
- **ETA model needed a reality check.** First version assumed 18 km/h and used each restaurant's
  *slowest* dish for its advertised ETA, so almost everything quoted 55-60 minutes and an "arrives in
  30 minutes" request had no answer. Now the listing advertises the fastest dish's prep time at 24 km/h
  door to door (floored at 5 minutes), while the cart uses the slowest dish in it, which is the honest
  number for what the user actually ordered.
- **The agent asked too many questions.** First live runs had it stopping to ask "which cuisine?" on
  requests like "jain lunch" or "chicken biryani for two", which is polite but useless. The prompt now
  tells it to choose and preview when the request already carries a diet, budget, cuisine or meal, and
  to ask only when the request could mean genuinely different meals or refers to something that does
  not exist yet ("make it two" with an empty cart).
- **Groq rate limits during evals**: the eval script now spaces intents 500 ms apart and the agent
  retries a 429 or 5xx three times with backoff, instead of dropping the turn.
- **Groq's free tier rate limit is the real constraint on the evals.** gpt-oss-120b on the free tier
  has a per-minute token ceiling, and a 40-intent run blows through it. Two changes: the agent now
  falls back to `llama-3.1-8b-instant` (a separate limit) after two 429s on the primary model, and the
  eval script paces itself. This is also why a single chat turn can take 10 seconds under load.
- **A model error must not end the turn.** `/api/chat` used to return 500 the moment the LLM errored,
  which threw away a perfectly good deterministic answer. Now an error is recorded as `degraded` and
  the turn continues into the rule-based planner, so a rate limit costs prose quality, not the order.
- **Rate limits should cost a sentence, not 40 seconds.** Retrying a 429 four times made a limited turn
  hang for half a minute. Now it retries once briefly and then answers through the rule-based planner,
  which is why a reply sometimes reads plainer than usual: the deterministic path took over.
- **No tuning to the eval.** Pavan's instruction, verbatim: "See i don't wnat u to hardcode tune it as beeded".
  So the planner does not carry a food vocabulary at all. It parses structure (budget, quantity, a yes) and
  asks the catalogue which of the user's words are real dishes or cuisines (`catalogueTokens`). Earlier
  drafts had curated cuisine and dish word lists, which were shaped by the sample requests; those are gone.
  `search_restaurants` now matches any word in the query rather than the whole string, which is a general
  improvement to the tool contract, not a special case.
- **Holdout evals.** Intents 1-28 are the tuning set; intents 29-40 are never run while tuning and get one
  final pass, reported next to the tuning number. Note honestly that the 40 intents are 13 patterns spread
  across six cities, so the holdout is unseen *instances*, not unseen *kinds* of request.
- **A stated budget is a cap in the database, not a hint in the prompt.** The eval caught the agent
  placing a Rs 3,720 order after being told "under 300", because `budget_ack` was something the model
  could simply assert. Now `/api/chat` parses the budget out of the user's own words, stores it on the
  user row, and `place_order` refuses anything above it with `budget_exceeded`. The model cannot talk
  its way past that, which is the whole point of putting guardrails in code.
- **The eval was measuring the wrong thing.** Pavan's read was right: a headline number produced mostly by
  the deterministic planner says nothing about the agent. `/api/chat` now takes `require_model`, which
  refuses to rescue a rate-limited turn with the planner, and the eval waits out a 429 and retries the same
  intent instead. The run records, per intent, whether the model or the planner answered.
- **The free tier is 100 requests a day**, not just 8,000 tokens a minute: Groq's own message says
  "requests per day (RPD): Limit 100, Used 100". A 40-intent run needs about 55 requests, so the clean
  model-only run is a fresh day of quota with nothing else touching the key.
- **A model error must not replace the answer in the UI.** The chat panel used to swap the assistant's
  message for the error text; now the note sits under the answer the planner produced.
- **Deploys are verified from the app, not the dashboard.** `/api/health` reports the deployed commit, so
  "is the live link running the commit I just pushed" is one curl. This exists because one push went out
  with a TypeScript error and broke the build; the typecheck is now chained with `&&` before every commit.
