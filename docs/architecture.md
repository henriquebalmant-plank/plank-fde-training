# WorkBot architecture

WorkBot answers employees' questions, turns messages and documents into work requests, and researches those requests. This describes the code after Day 24, for an engineer who will change it. It does not say what production runs. Where this file and the code differ, the code wins.

## What runs

One Next.js app serves the pages, the API and the workflow steps. Inngest decides when a step runs and calls the app back at `/api/inngest`. The scripts in `cli/` use the same `src/lib` modules outside Next.js.

```mermaid
flowchart LR
  subgraph Entry["Entry points"]
    Web["Web pages: chat, voice, requests, dashboards, admin"]
    API["HTTP API: /api/*"]
    CLI["Terminal: pnpm chat, explain, eval and others"]
  end
  subgraph App["Next.js app"]
    Routes["Routes and Server Actions"]
    Lib["src/lib: agents, tools, extraction, tracing"]
    Steps["src/inngest: document approval, reminders, watch"]
  end
  Engine["Inngest: events, retries, waits, schedules"]
  DB[("Postgres with pgvector")]
  Files["content/knowledge: Markdown files"]
  Models["Models: Anthropic, or OpenAI through ROUTES"]
  Out["Outside: web pages, Voyage AI, Brave Search, PostHog"]
  Web --> Routes
  API --> Routes
  CLI --> Lib
  Routes --> Lib
  Routes -- events --> Engine
  Engine -- runs steps --> Steps
  Steps --> Lib
  Lib --> DB
  Lib --> Files
  Lib --> Models
  Lib --> Out
```

## Agents and workflows

| Part                                                    | Pattern                                      | Model                                                                                                                           | Tools                                                                                                                                                                         | What ends a run                                                                            |
| ------------------------------------------------------- | -------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| Web chat, `/api/chat`                                   | One agent with tools                         | Task chat: small                                                                                                                | `calculator`, `find`, `ls`, `cat`, `grep` (FAQ and policies only), `read_url`                                                                                                 | An answer, 8 model calls, or 60 s. 1,024 output tokens per call                            |
| Terminal chat, `pnpm chat`                              | One agent with tools                         | Haiku, or the one `/model` names                                                                                                | The same over every section, plus `save_note`, and `web_search` with a Brave key                                                                                              | An answer or 8 model calls                                                                 |
| Research analyst, Investigate button and `/investigate` | Orchestrator with two specialists as tools   | Button: task research (large) for the analyst, read (small) for the specialists. Terminal: the session's model and the cheapest | Analyst: the specialists, `save_finding`, `write_report`. Knowledge: `find`, `ls`, `cat`, `grep`. Web: `read_url`, `browse_site`, and `web_search` in the terminal with a key | Analyst: a report, 15 steps, $0.50 or 300 s. Specialist: an answer, 8 steps, $0.20 or 90 s |
| Policy explainer, `pnpm explain`                        | Orchestrator with researcher, writer, editor | Haiku for all, on the Claude Code sign-in                                                                                       | Researcher only: `find`, `ls`, `cat`, `grep`                                                                                                                                  | The editor approves, 2 revisions, 24 turns or $0.50                                        |
| `/research` in the terminal                             | Fixed chain: plan, collect, extract, write   | Haiku plans, Sonnet extracts and writes                                                                                         | None; code reads the sources                                                                                                                                                  | The last step, or a plan that is invalid twice                                             |
| Voice, `/api/voice`                                     | Fixed steps: ask, then file                  | Task triage: small                                                                                                              | None                                                                                                                                                                          | A request is filed, after 2 questions at most                                              |
| Document approval                                       | Event-driven workflow                        | Task extract: small                                                                                                             | None                                                                                                                                                                          | Stored, rejected, expired or failed                                                        |
| Reminders (daily, 09:00 UTC) and watch (hourly)         | Scheduled workflow                           | None                                                                                                                            | None                                                                                                                                                                          | Every notice is written                                                                    |

WorkBot is a hybrid: each part uses the pattern with the fewest moving parts that fits its task. A chat question needs an unknown number of lookups in one conversation, so one agent with a step limit is enough. Research mixes private documents with untrusted web pages, so each specialist gets its own tools and context, and the analyst sees only their answers. A document always takes the same steps and may wait days for a person, so code fixes the order and Inngest holds the wait. Voice and `/research` have known steps, so code orders them too.

## Data

- **Postgres** holds everything shared (`src/lib/schema.ts`): `requests` and their `reports`, `recordings` and `documents`; `inbox` and `notifications`; `memories`, `notes`, `prompts`, `traces` and `chunks`. Without `DATABASE_URL`, an embedded Postgres in `.data/pg` stands in.
- **`inbox.bytes`** keeps each uploaded file, so a retried step can read it again. The other upload paths keep only the extracted record.
- **`content/knowledge/`** is the source of the policies and guides, versioned in git. `chunks` is its search index, rebuilt with `pnpm knowledge:index`.
- **The browser** keeps chat conversations in `localStorage`. The server stores no transcript.
- **Inngest** stores events and step results: ids and decisions, but also the extracted record, because the `extract` step returns it.

### A chat message

This is the web chat. The terminal chat keeps its history in the process until it ends; it has no `memories`, and `save_note` only writes to `notes`.

1. The browser sends the whole conversation, 1 MB at most. The route takes a token from the visitor's bucket (20 messages at once, then one every 15 s) and validates the messages.
2. **Memory comes from two places.** Within a conversation, it is the history the browser just sent. When that history is over about 24,000 tokens, the first and latest messages stay whole and the small model summarizes the rest. Across conversations, it is the newest 50 facts in `memories` for the `visitor` cookie, so another browser starts with none.
3. The system prompt comes from `prompts`; a visitor always gets the same version until the traffic split changes on `/admin/prompts`. Memories and the summary follow it as information, not instructions.
4. The chat task's model answers and calls tools, streaming the text to the browser.
5. After a completed reply, the small model takes up to 3 new facts from the exchange and stores them in `memories`. Every model call in these steps adds a row to `traces`, without its content.

### A document

1. `/admin/inbox` stores the file (PDF, PNG, JPEG or WebP; 10 files and 4 MB in all per upload) and sends `document/received` with its id.
2. The small model names the kind (invoice, email, letter or job posting), then fills in that kind's schema with a confidence from 0 to 1 per field. A reply that doesn't fit the schema goes back to the model, 3 calls at most per step.
3. **If any field scores under 0.7 or has no score, the document is doubtful.** The run marks it `awaiting_review`, writes a notice to the reviewers and waits up to 3 days. Approve continues; Reject ends as `rejected`; no answer ends as `expired`. Neither of those two files a request. The daily reminder names documents that have waited over 24 hours.
4. An approved or confident document becomes a request (invoices to finance, the rest to operations), its record is attached, and the uploader's notice is written.

**The other two upload paths have no wait.** `POST /api/documents` and the upload on `/requests/new` file the request at once, doubtful or not, and the request page lists the fields to check.

## Models and cost

Every AI SDK call names one of 8 tasks. The table in `src/lib/routing.ts` gives each task its models in order, and [routing.md](routing.md) says why, with the scores. `ROUTES` replaces a task's first model. **Small** is `claude-haiku-5-5` and **large** is `claude-sonnet-5-5`; on OpenAI they are `gpt-5.4-nano` and `gpt-5.4`, which no task uses, because there is no key. The terminal chat, `/research` and `pnpm explain` choose their own model.

| Call                                                        | Default model                                                   | Input / output, $ per million tokens |
| ----------------------------------------------------------- | --------------------------------------------------------------- | ------------------------------------ |
| Tasks chat, summarize, extract, triage and read             | Small, then large: `claude-haiku-5-5`                           | 0.10 / 0.50                          |
| Tasks generate and research                                 | Large, then small: `claude-sonnet-5-5`                          | 2.00 / 10.00                         |
| Task judge, in the evals only                               | Large, with no fallback: `claude-sonnet-5-5`                    | 2.00 / 10.00                         |
| `/research` extract and write steps                         | `claude-sonnet-5-5` (`gpt-5.4` on OpenAI)                       | 2.00 / 10.00 (2.50 / 15.00)          |
| `/research` plan step, and the terminal chat                | The provider's first model: `claude-haiku-5-5` (`gpt-5.4-mini`) | 0.10 / 0.50 (0.75 / 4.50)            |
| `pnpm explain`                                              | `claude-haiku-5-5`                                              | 0.10 / 0.50                          |
| The terminal chat, only when `--model` or `/model` names it | `claude-opus-5-5`                                               | 4.00 / 20.00                         |
| `find` by meaning, only with `VOYAGE_API_KEY`               | `voyage-3.5`                                                    | Not listed in the code, not traced   |

Example, by arithmetic: a chat reply that uses 6,000 input and 400 output tokens costs $0.0008 on Haiku and $0.016 on Sonnet, before cache discounts. A document takes 2 calls and about $0.0006: `pnpm extract:eval` reads 18 for about a cent. On Haiku a token read from the prompt cache costs 0.1 of the input price, and one written costs 1.25. The analyst's $0.50 covers its own calls only: each specialist call can add $0.20, and `browse_site` calls come on top. `/admin/traces` shows actual spend for the app, the workflows, `pnpm chat`, `pnpm eval` and `pnpm routes`; the other terminal scripts aren't traced.

## Technology

| Need                      | Choice                                                                                       | Reason                                                                      |
| ------------------------- | -------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------- |
| Pages and API             | Next.js 16 on Vercel                                                                         | One codebase and one deploy                                                 |
| Storage and search        | Postgres with pgvector                                                                       | Rows, word search and vectors in one place                                  |
| Waits, retries, schedules | Inngest                                                                                      | A run survives a restart and waits days without a process                   |
| Model calls               | AI SDK; the terminal chat has its own loop in `providers.ts`                                 | Streaming, structured output and two providers behind one interface         |
| Agents                    | Our own loop for the analyst, the AI SDK's for chat, the Claude Agent SDK for `pnpm explain` | Limits on steps, dollars and time; [no framework did better](frameworks.md) |
| Input and output checks   | Zod                                                                                          | One schema language for forms, API bodies and model output                  |

## Tradeoffs

- **One agent over several for chat**, because one conversation needs one context, at the price of a single tool list and prompt for every question.
- **The small model first, except for dashboards and research**, because the evals show no gap that pays for 17 to 20 times the cost, at the price of trusting evals that are easy for both sizes. `pnpm routes` measures the models, and `pnpm eval` a prompt before it gets traffic.
- **History in the browser over a transcript table**, because it needs no storage and no owner before sign-in exists, at the price of losing it with the browser and having nothing to audit.
- **Inngest over work inside the request**, because a review can take days, at the price of one more service and of steps that can run twice. Each step has at most one insert, placed last, so only a failure right after it can write a duplicate.
- **Our own loop for the analyst over a framework**, because it already has the limits we need and Inngest handles the waits, at the price of starting a killed agent run again. [The same agent on 3 frameworks](frameworks.md) has the numbers, and `pnpm frameworks` repeats them.
- **An in-memory rate limit over a shared one**, because it needs no service, at the price of a separate count in each server process.

## Reliability

**Limits and guards that exist**

- Every route that takes a body caps its size. Agents stop at the limits in the first table; only the analyst, its specialists and the explainer have a dollar limit. A tool result is cut at 10,000 characters.
- Model calls are retried: 2 times by the AI SDK, 3 in the terminal chat. Workflow steps are retried 3 times; a document whose step still fails is marked `failed` with the error.
- A call that fails with an outage, an overload or a rate limit goes to the task's next model at once, in the web app, the workflows and the scripts that name a task. The retries wrap the whole chain. A stream that has started is never moved.
- `read_url` refuses private addresses, reads 512 KB at most and stops after 10 s. Web text is marked as untrusted.
- The hourly watch writes a notice to ops when over 10% of at least 10 calls failed in an hour, or a day's spend passes $5 (`ALERT_DAILY_DOLLARS`).
- `/admin/prompts` can't change anything on production.

**When a service is down**

| Service                                           | What happens                                                                                                                                                                                                                                                                                        | Fallback                                                 |
| ------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------- |
| **Model provider**                                | One model down: the task's next model answers. All of Anthropic down: after 3 tries the chat says it can't reach its model and offers to try again; voice, message intake, dashboards and research fail, and workflow documents end as `failed`. The chat's summary and memory steps can be skipped | Another Anthropic model; **none** for the whole provider |
| **Postgres**                                      | Requests, inbox, dashboards and admin data fail; `/api/health` answers 503. The chat goes on with the prompt in the code and no memories; `find` fails, but `ls`, `cat` and `grep` read the files                                                                                                   | **None** for stored data; the chat runs reduced          |
| **Inngest**                                       | An inbox upload fails and its files are discarded. Waiting runs and schedules stop. The other two upload paths still work                                                                                                                                                                           | **None**                                                 |
| Voyage AI                                         | Without a key, or without embeddings on every chunk, `find` matches words. With both, an outage makes `find` fail: it doesn't switch to words                                                                                                                                                       | Only when unset                                          |
| Browser for `browse_site`                         | One more try in a new browser, then the page's plain text                                                                                                                                                                                                                                           | Yes                                                      |
| PostHog, which counts steps of the request funnel | The event is dropped after 2 s at most. Nothing the user does fails                                                                                                                                                                                                                                 | Not needed                                               |
| Brave Search, a web page                          | The tool returns an error and the model goes on                                                                                                                                                                                                                                                     | The model adapts                                         |

## Missing: proposed backlog items

Each was checked against the code. Only sign-in has a ticket.

1. **A second provider in the chains:** every task falls back to another Anthropic model, so an outage of the whole provider still stops WorkBot. It needs an OpenAI key and a measured route.
2. **Circuit breaker:** stop calling a provider that keeps failing, and try again after a pause.
3. **Response cache:** reuse the answer to a repeated question. Today only the provider's prompt cache and the policy pages are cached.
4. **Shared rate limit:** count in one store for all processes, and cover every route that spends. Today only the chat has a limit, and a caller who sends a new `visitor` cookie each time avoids it.
5. **Transcripts:** store conversations on the server, with an owner and a retention period. Needs sign-in.
6. **Sign-in (WB-21):** anyone who can reach the app can open `/admin`, review documents and spend on the model key. The `visitor` cookie identifies a browser, not a person.
7. **Corrections in review:** the workflow accepts corrected fields, but the inbox page only sends Approve or Reject.
8. **Delivery of notices:** `notifications` is an outbox shown on `/admin/inbox`; nothing sends email or chat messages.
9. **Word search when Voyage AI is down:** `find` could use its word mode instead of failing.
10. **Retention:** processed files in `inbox` and rows in `traces` are never deleted.
11. **Address guard on Investigate:** the button passes `browse_site` a browser that trusts its start address, which a model picks, so it can open a private address or a local file. The tool's own default allows public addresses only. It applies where Chrome is installed.
