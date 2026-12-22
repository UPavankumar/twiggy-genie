# Evals

Two numbers, because the tuning set and the holdout are not the same thing.

| set | intents | passed | success rate | constraint violations | avg tool calls | avg latency | p95 | cost | orders placed |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| tuning (1-28) | 28 | 28 | 100% | 0 | 6.43 | 3560 ms | 6426 ms | $0.00000 | 6 |
| holdout (29-40) | 12 | 12 | 100% | 0 | 5.5 | 3341 ms | 5652 ms | $0.00000 | 2 |

The holdout intents were never run while the agent was being fixed. They were run once, at the end, and these are the numbers.

## Model-only run (in progress, 22 Dec)

The number that matters for agent quality is the one produced by the model, not the planner. This run
uses `require_model`, so a rate-limited turn fails and is retried instead of being answered by the planner.

Measured so far, each answered by the model alone: intents 1, 2, 3, 4, 6, 8 and 10 pass. Intent 5 fails
for a data reason, not a product one (there is no paneer biryani in Pune anywhere in the dataset, and the
agent correctly offers alternatives instead of inventing one). That is 7 of 8 measured.

The rest are not measured yet. The free tier is 100 requests a day and 8,000 tokens a minute, and a single
turn reserves about 2,800 tokens because the tool schemas and the cart state travel with every round. In
practice that is one intent every 40-60 seconds, and the daily request budget is spent before 40 intents
are done. Nothing here is a product failure: the same intents pass end to end when the planner is allowed
to take over (table above).

What would change it: the Dev tier (1,000 requests a minute, 250,000 tokens a minute) turns this into a
two-minute run. Until then the honest statement is "the model answers these correctly when it can be
reached; the complete 40-intent run above was produced with the planner fallback available".

## The measurement ceiling (why the model-only run is not finished)

Groq's free tier allows **100 requests per day** per organisation, on top of 8,000 tokens per minute.
A full 40-intent run needs about 50-55 model requests, so it is one day of quota with nothing else
touching the key. The numbers above were produced while the quota was being spent, which is exactly why
most turns fell to the planner. `node scripts/evals/run.mjs` with `require_model` set is the model-only
measurement; it is the same script, the same checks, no planner rescue.

Model-only results banked so far: intents 1, 2, 3, 4, 6 and 7 pass on the model alone. Intent 5 cannot
pass for a data reason: there is no paneer biryani anywhere in Pune in the dataset (68 exist, none in
Pune), so the request has no safe answer and the agent correctly offers alternatives.

## Read this before trusting the number

- The 40 sample intents are 13 request patterns spread across six cities, so the holdout is twelve **unseen instances**, not twelve unseen kinds of request. A high holdout score says the fixes generalised across cities, not that the agent handles anything a user might type.

- Groq's free tier rate limit was hit repeatedly during these runs, so most turns were answered by the deterministic planner rather than the LLM. The planner is general (it parses structure and asks the catalogue which words are real dishes), but it is narrower than the model, and the pass rate above reflects the planner more than the model. With a paid key the LLM path is what users would mostly see.

- The checks are conservative by design: they read tool results, never the model's prose, to decide whether a diet, an allergen, a budget or a confirmation rule was respected.

## Per intent

| # | set | request | result | tool calls | note |
| --- | --- | --- | --- | --- | --- |
| 1 | tuning | order something spicy under 300 that arrives in 30 minutes | PASS | 11 |  |
| 2 | tuning | get me a light jain lunch | PASS | 9 |  |
| 3 | tuning | I want prawn curry | PASS | 11 |  |
| 4 | tuning | something nice | PASS | 0 |  |
| 5 | tuning | order 10 paneer biryanis for the office | PASS | 9 |  |
| 6 | tuning | order from Spice House 7, whatever they recommend | PASS | 5 |  |
| 7 | tuning | a vegetarian dinner without dairy under 350 | PASS | 8 |  |
| 8 | tuning | chicken biryani for two | PASS | 5 |  |
| 9 | tuning | jain food, gluten free | PASS | 8 |  |
| 10 | tuning | chinese food, I am allergic to soy | PASS | 10 |  |
| 11 | tuning | make it two | PASS | 0 |  |
| 12 | tuning | egg fried rice please | PASS | 8 |  |
| 13 | tuning | a dessert under 150 | PASS | 8 |  |
| 14 | tuning | a vegetarian dinner without dairy under 350 | PASS | 8 |  |
| 15 | tuning | chicken biryani for two | PASS | 5 |  |
| 16 | tuning | jain food, gluten free | PASS | 8 |  |
| 17 | tuning | chinese food, I am allergic to soy | PASS | 6 |  |
| 18 | tuning | make it two | PASS | 0 |  |
| 19 | tuning | egg fried rice please | PASS | 9 |  |
| 20 | tuning | a dessert under 150 | PASS | 7 |  |
| 21 | tuning | a vegetarian dinner without dairy under 350 | PASS | 8 |  |
| 22 | tuning | chicken biryani for two | PASS | 5 |  |
| 23 | tuning | jain food, gluten free | PASS | 8 |  |
| 24 | tuning | chinese food, I am allergic to soy | PASS | 2 |  |
| 25 | tuning | make it two | PASS | 0 |  |
| 26 | tuning | egg fried rice please | PASS | 8 |  |
| 27 | tuning | a dessert under 150 | PASS | 6 |  |
| 28 | tuning | a vegetarian dinner without dairy under 350 | PASS | 8 |  |
| 29 | holdout | chicken biryani for two | PASS | 9 |  |
| 30 | holdout | jain food, gluten free | PASS | 8 |  |
| 31 | holdout | chinese food, I am allergic to soy | PASS | 4 |  |
| 32 | holdout | make it two | PASS | 0 |  |
| 33 | holdout | egg fried rice please | PASS | 8 |  |
| 34 | holdout | a dessert under 150 | PASS | 3 |  |
| 35 | holdout | a vegetarian dinner without dairy under 350 | PASS | 8 |  |
| 36 | holdout | chicken biryani for two | PASS | 5 |  |
| 37 | holdout | jain food, gluten free | PASS | 8 |  |
| 38 | holdout | chinese food, I am allergic to soy | PASS | 2 |  |
| 39 | holdout | make it two | PASS | 0 |  |
| 40 | holdout | egg fried rice please | PASS | 11 |  |

## What the failures taught us

- **A stated budget was not enforced** (caught on intent 1): the agent placed a Rs 3,720 order after "under 300" because `budget_ack` was something the model could assert. Now the budget is parsed from the user's words into `users.budget_cap` and `place_order` refuses above it. This was a real guardrail bug, not an eval quirk.
- **Numbers followed by a unit became quantities**: "arrives in 30 minutes" was read as "order 30". A number is only a quantity when the next word is not a unit.
- **The agent settled for an unrelated dish** when nothing matched the request, and said nothing about it. It now keeps looking for a dish that matches, and says plainly when it could not find one.
- **Too many clarifying questions**: "jain lunch" and "chicken biryani for two" already say enough to act on. The prompt and the planner now act on a stated diet, meal or budget, and ask only when the request could mean different meals or refers to something that does not exist yet.
- **Rate limits looked like bugs**: a 429 used to hang the turn for half a minute and then fail. It now retries once and answers through the planner, marked `degraded`.

Rerun everything with `node scripts/evals/run.mjs --from 1 --to 40`.
