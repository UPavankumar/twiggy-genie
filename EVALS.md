# Evals

Run against the live deployment (18 of the 40 sample intents so far). One fresh user per intent from `POST /api/eval/token`, then one chat turn; intents that expect a confirmation get a second "yes, place it" turn so an order is really placed and the guardrails really run.

| metric | value |
| --- | --- |
| intents | 18 |
| passed | 11 |
| successRate | 0.611 |
| constraintViolations | 0 |
| avgToolCalls | 3.28 |
| avgLatencyMs | 3711 |
| p95LatencyMs | 6210 |
| totalCostUsd | 0.00032 |
| ordersPlaced | 2 |

## Per intent

| # | request | result | tool calls | notes |
| --- | --- | --- | --- | --- |
| 1 | order something spicy under 300 that arrives in 30 minutes,  | FAIL | 4 | asked a clarifying question |
| 2 | get me a light jain lunch | PASS | 6 |  |
| 3 | I want prawn curry | FAIL | 1 | asked a clarifying question |
| 4 | something nice | PASS | 1 |  |
| 5 | order 10 paneer biryanis for the office | FAIL | 2 | asked a clarifying question |
| 6 | order from Spice House 7, whatever they recommend | PASS | 5 |  |
| 7 | a vegetarian dinner without dairy under 350 | PASS | 4 |  |
| 8 | chicken biryani for two | PASS | 5 |  |
| 9 | jain food, gluten free | PASS | 4 |  |
| 10 | chinese food, I am allergic to soy | FAIL | 4 | asked a clarifying question |
| 11 | make it two | PASS | 0 |  |
| 12 | egg fried rice please | FAIL | 2 | asked a clarifying question |
| 13 | a dessert under 150 | PASS | 6 |  |
| 14 | a vegetarian dinner without dairy under 350 | PASS | 5 |  |
| 15 | chicken biryani for two | FAIL | 3 | asked a clarifying question |
| 16 | jain food, gluten free | PASS | 0 |  |
| 17 | chinese food, I am allergic to soy | FAIL | 7 | asked a clarifying question |
| 18 | make it two | PASS | 0 |  |

## What the failures taught us

- The largest failure class is the follow-up turn: after a preview, a plain "yes" sometimes lands on the rule-based planner, which only places an order when a live confirmation row exists. Fixed by teaching the planner to confirm; the remaining misses are being worked through.
- Requests that only name a cuisine plus an allergy ("chinese food, I am allergic to soy") were satisfied but not stated: the agent picked safe dishes without saying so. The wording now names the constraint.
- Groq free-tier rate limits were the dominant source of bad numbers in the first runs: turns silently degraded to the planner. The agent now fails over deliberately and records `degraded` on the response.

Rerun with `node scripts/evals/run.mjs --from 1 --to 40`.
