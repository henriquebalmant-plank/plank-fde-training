# Which model does which job

Every model call names a task, and one table, `routes` in [content/defaults.json](../content/defaults.json), says which models may do it and in what order. A customer's file can replace a task's routes, and `ROUTES` puts one first ([the levels](config.md#the-levels)). The choice comes from `pnpm routes`, which runs the same evals on every route.

## The routes

A route is a provider and a size, such as `anthropic/small`. The second route is the fallback of the first; the judge has none.

| Task      | First route       | Fallback          | Used for                            | Why                                                                                                                                                                                                    |
| --------- | ----------------- | ----------------- | ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| chat      | `anthropic/small` | `anthropic/large` | Web chat replies                    | Measured. The scores are 0.95 and 0.96, closer than the judge can tell apart. Large costs 17 times as much per case.                                                                                   |
| extract   | `anthropic/small` | `anthropic/large` | Documents, memories, supplier pages | Measured. Both sizes read every field of the 18 documents right. Large costs 18 times as much per document.                                                                                            |
| triage    | `anthropic/small` | `anthropic/large` | Message intake, voice               | Measured. The scores are 0.96 and 0.98, one half point apart over 24 answers. Large costs 20 times as much per message.                                                                                |
| summarize | `anthropic/small` | `anthropic/large` | The older part of a long chat       | Not measured. It follows extraction, the nearest measured task: both keep the facts of a text. A failed summary is left out, so a mistake costs little.                                                |
| read      | `anthropic/small` | `anthropic/large` | Screenshots, recordings             | Not measured. It follows extraction, which also reads images and PDFs. It makes the most calls per job, so its price counts most.                                                                      |
| judge     | `anthropic/large` | None              | Scoring answers in the evals        | Not the model under test: the chat runs on small, and a model can be kind to its own work. For the same reason it has no fallback. It runs only in evals and `pnpm routes`, never in the app.          |
| generate  | `anthropic/large` | `anthropic/small` | Dashboards                          | Not measured, and no measured task is close. The course puts page layout on the large model. One dashboard cost $0.03 and took 9.4 s.                                                                  |
| research  | `anthropic/small` | `anthropic/large` | The research analyst                | Measured by the course, not here: [one agent against several](#one-research-agent-against-several). One small agent scored 0.92, against 0.71 for one large, which cost 17 times as much per question. |

`ROUTES` replaces a task's first route and keeps the rest. `ROUTES=judge=anthropic/large` was the way to a stricter judge until 2026-12-28; it is now the default. To put the chat on `anthropic/large`, give the judge another model too.

Vercel should have `ROUTES=generate=anthropic/small`: `/dashboards` is open to anyone until sign-in exists (WB-21), and Sonnet costs 20 times Haiku per token.

Three programs choose their own model: the terminal chat, its `/research` chain and `pnpm explain`.

## The measurements

`pnpm routes --runs 2` on 2026-12-23: 367 calls, $0.71 with the judge, just under 3 minutes. Four cases ran at a time, and the small model judged the chat.

| Task    | Provider  | Size  | Model               | Mean score | Standard deviation | Dollars per case | p95    |
| ------- | --------- | ----- | ------------------- | ---------- | ------------------ | ---------------- | ------ |
| chat    | anthropic | small | `claude-haiku-5-5`  | 0.95       | 0.10               | $0.0005          | 2.3 s  |
| chat    | anthropic | large | `claude-sonnet-5-5` | 0.96       | 0.09               | $0.0078          | 2.7 s  |
| chat    | openai    | small | `gpt-5.4-nano`      | no key     | no key             | no key           | no key |
| chat    | openai    | large | `gpt-5.4`           | no key     | no key             | no key           | no key |
| extract | anthropic | small | `claude-haiku-5-5`  | 1.00       | 0.00               | $0.0006          | 3.3 s  |
| extract | anthropic | large | `claude-sonnet-5-5` | 1.00       | 0.00               | $0.0113          | 3.2 s  |
| extract | openai    | small | `gpt-5.4-nano`      | no key     | no key             | no key           | no key |
| extract | openai    | large | `gpt-5.4`           | no key     | no key             | no key           | no key |
| triage  | anthropic | small | `claude-haiku-5-5`  | 0.96       | 0.14               | $0.0001          | 1.2 s  |
| triage  | anthropic | large | `claude-sonnet-5-5` | 0.98       | 0.10               | $0.0030          | 1.6 s  |
| triage  | openai    | small | `gpt-5.4-nano`      | no key     | no key             | no key           | no key |
| triage  | openai    | large | `gpt-5.4`           | no key     | no key             | no key           | no key |

- **Chat:** the 12 golden cases, scored by a judge. **Extraction:** the 18 documents, scored by the share of expected fields that are right, or 0 for a wrong kind. **Triage:** 12 messages, half a point each for the team and the priority.
- **p95** is the slowest call in 20, for one model call and not for a whole reply. Dollars are for the whole case, without the judge.
- **The judge is noisy.** Over 24 chat answers a deviation of 0.10 gives a standard error of 0.02, so a gap of 0.01 says nothing.
- **These sets are too easy to separate the sizes.** Extraction is at the maximum for both. The result shows that the small model is enough for these cases, not that the two are equal. Harder cases are the next step.
- The small model also judged its own answers, and a model can be kind to its own work. Since 2026-12-28 the large model judges ([D16](../brain/architecture/decisions.md)), so a new run is not comparable with this table. `pnpm eval:calibrate` compares the judge with a person.
- **The large judge accepts good replies; whether it catches bad ones is not tested.** On 2026-12-28 it was within 0.25 of a person on 20 of 20 replies, 2 of them exactly 0.25 away, and 0.06 below the person on average. The person gave all 20 full marks. The next calibration should use the replies with the lowest scores.

## One research agent against several

The research analyst was a large agent with 2 small specialists. The course ran 17 golden cases of kind "answer" through that design and through one agent with the same tools, on each size. A judge scored the reports. **These are [the course's published figures](https://joinplank.com/ai-fde-course/architecture-principles-day-26), not a run of this repository:**

| Design                       | Mean score | Standard deviation | Dollars per question | Seconds per question |
| ---------------------------- | ---------- | ------------------ | -------------------- | -------------------- |
| Large analyst, 2 specialists | 0.73       | 0.20               | $0.018               | 18                   |
| One agent, large             | 0.71       | Not published      | $0.028               | 8                    |
| One agent, small             | 0.92       | 0.16               | $0.0016              | 6                    |

- **The rule, fixed before any run:** a difference below the detectable change, `1.96 * sd * sqrt(2 / n)` with the larger deviation, goes to the cheaper design; above it, the better score wins.
- **The result:** the small agent beats the specialists by 0.19, over a detectable 0.13, and costs 11 times less.
- **Our own run on 2026-12-28 was cut short,** because the API account ran out of credit. It scored the old design at 0.89 (deviation 0.18, $0.018 a question) on the first 7 cases, and no other design. So the gap here may be smaller than the course's, and one agent's score on these cases is unknown.

## What an OpenAI key would change

OpenAI's rows were never measured, so no route uses it. Its code is tested offline only. With `OPENAI_API_KEY` set, `pnpm routes --provider openai` fills those rows. A route that scores as well could then take over a task, or stand third in its chain.

That third place is the larger gain. Every route is on Anthropic today, so the fallback covers one model failing, not the whole provider.

## The layer

- [settings.ts](../src/lib/settings.ts) has the tasks and the check of the routes, and [routing.ts](../src/lib/routing.ts) builds the models and reads `ROUTES`. A pair that names no task or route throws, and lists the ones it accepts.
- [models.ts](../src/lib/models.ts) gives the app its models, and [cli/models.ts](../cli/models.ts) gives them to the terminal scripts.
- [fallback.ts](../src/lib/fallback.ts) chains a task's models and simulates outages.
- [providers.ts](../src/lib/providers.ts) keeps the model ids and prices, and the terminal chat's own loop on both raw SDKs.

The AI SDK hides most of what differs between the providers. The two `stream` functions in `providers.ts` show it:

| What                | Anthropic Messages API                              | OpenAI Responses API                                      |
| ------------------- | --------------------------------------------------- | --------------------------------------------------------- |
| System prompt       | `system`, beside `messages`                         | `instructions`, beside `input`                            |
| Tool definition     | `input_schema`                                      | `parameters`, with a `strict` mode that needs every field |
| Tool call           | A `tool_use` block in the reply                     | A `function_call` item in the output                      |
| End of a tool round | `stop_reason` is `tool_use`                         | A completed response that still holds a `function_call`   |
| Tool result         | A `tool_result` block in the next user message      | A `function_call_output` item added to the input          |
| Streamed text       | `content_block_delta` with a `text_delta`           | `response.output_text.delta`                              |
| Input tokens        | Cached tokens are counted apart from `input_tokens` | Cached tokens are part of `input_tokens`                  |
| Reasoning effort    | `output_config.effort`                              | `reasoning.effort`                                        |

Prompt caching still shows through: the chat route marks its system prompt with `providerOptions.anthropic.cacheControl`, which OpenAI's adapter ignores.

## When a model can't be reached

| Failure                                                             | What WorkBot does                                       | What the person sees                                               |
| ------------------------------------------------------------------- | ------------------------------------------------------- | ------------------------------------------------------------------ |
| Outage, overload, timeout or rate limit (5xx, 408, 429, no network) | Hands the same call to the task's next model at once    | An answer, from the other model                                    |
| Every model of the task fails that way                              | Tries the whole chain 3 times, waiting between attempts | "WorkBot cannot reach its model right now. Try again in a minute." |
| Bad request or bad key (400, 401)                                   | Stops, because it would fail on any model               | The same sentence                                                  |
| The reply breaks after it has started                               | Stops, because part of the reply is already on the page | The part that arrived, and the same sentence                       |
| The model refuses                                                   | Nothing: a refusal is an answer                         | The refusal                                                        |

This is the chat. Other pages and routes use the same chains and show their own error when a chain fails.

Rehearsed on 2026-12-23 with `OUTAGE`, which fails calls before they reach the network:

- **`OUTAGE=claude-haiku-5-5`:** the chat answered. For each of its 3 calls, `/admin/traces` shows a failed Haiku call, "Simulated outage of claude-haiku-5-5", and then the Sonnet call that answered.
- **`OUTAGE=anthropic`:** the chat showed the sentence and a Try again button after 6.4 s, with the question still on the page. The traces show 6 failed calls: 2 models, 3 times.

`OUTAGE` works on your machine only. A Vercel build that has it fails.

Fallback works per call, so during a real outage every step of a reply first waits for the failing model. A circuit breaker would skip it, and is on [the list of what is missing](architecture.md#missing-proposed-backlog-items).
