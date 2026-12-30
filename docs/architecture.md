# WorkBot architecture

WorkBot answers employees' questions, turns messages and documents into work requests, and researches those requests. This describes the code after Day 27, for an engineer who will change it. It does not say what production runs. Where this file and the code differ, the code wins.

## What runs

One Next.js app serves the pages, the API and the workflow steps. Inngest decides when a step runs and calls the app back at `/api/inngest`. The scripts in `cli/` use the same `src/lib` modules outside Next.js. `site/`, the public site, is a second Next.js app that only links to the first. The coding CLIs reach the database, PostHog, Linear, GitHub and Figma through MCP servers. The product calls one of them, GitHub's, for the tickets.

```mermaid
flowchart LR
  subgraph Entry["Entry points"]
    Web["Web pages: chat, voice, requests, dashboards, admin"]
    API["HTTP API: /api/*"]
    CLI["Terminal: pnpm chat, explain, eval and others"]
  end
  Site["Public site: site/, a second Next.js app"]
  subgraph App["Next.js app"]
    Routes["Routes and Server Actions"]
    Lib["src/lib: agents, tools, extraction, tracing"]
    Steps["src/inngest: document approval, reminders, watch, sync, reconcile"]
  end
  Engine["Inngest: events, retries, waits, schedules"]
  DB[("Postgres with pgvector")]
  subgraph Config["Configuration"]
    Table["Settings: content/defaults.json, the customer's and ROUTES"]
    Prompts["Chat prompt versions: the prompts table"]
    Files["content/knowledge: Markdown files"]
    Customer["content/customers: name, teams, filing, rules"]
    Entities["content/entities: descriptions the code is generated from"]
  end
  Models["Models: Anthropic, or OpenAI through ROUTES"]
  Out["Outside: web pages, Voyage AI, Brave Search, PostHog"]
  Coders["Coding CLIs: Claude Code, Codex, OpenCode"]
  subgraph MCP["MCP servers"]
    Own["Ours, in mcp/: database (read only), posthog"]
    Hosted["Hosted: Linear, GitHub, Figma"]
  end
  Site -- links to --> Web
  Web --> Routes
  API --> Routes
  CLI --> Lib
  Routes --> Lib
  Routes -- events --> Engine
  Engine -- runs steps --> Steps
  Steps --> Lib
  Lib --> DB
  Lib --> Table
  Lib --> Files
  Prompts --- DB
  Lib --> Models
  Lib --> Out
  Lib -- tickets --> Hosted
  Coders --> Own
  Coders --> Hosted
  Own --> DB
  Own --> Out
```

## Agents and workflows

| Part                                                                                   | Pattern                                      | Model                                                        | Tools                                                                                                                                                       | What ends a run                                                                                                       |
| -------------------------------------------------------------------------------------- | -------------------------------------------- | ------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| Web chat, `/api/chat`                                                                  | One agent with tools                         | Task chat: small                                             | `calculator`, `find`, `ls`, `cat`, `grep` (FAQ and policies only), `read_url`                                                                               | An answer, 8 model calls, or 60 s. 1,024 output tokens per call                                                       |
| Terminal chat, `pnpm chat`                                                             | One agent with tools                         | Haiku, or the one `/model` names                             | The same over every section, plus `save_note`, `web_search` with a Brave key, and `find_ticket`, `file_ticket` and `comment_on_ticket` with a GitHub token  | An answer or 8 model calls                                                                                            |
| Research analyst, Investigate button and `/investigate`                                | One agent with tools                         | Button: task research (small). Terminal: the session's model | `find`, `ls`, `cat`, `grep` (FAQ and policies only), `read_url`, `browse_site`, `save_finding`, `write_report`, and `web_search` in the terminal with a key | A report, 15 steps, $0.50 or 300 s                                                                                    |
| Policy explainer, `pnpm explain`                                                       | Orchestrator with researcher, writer, editor | Haiku for all, on the Claude Code sign-in                    | Researcher only: `find`, `ls`, `cat`, `grep`                                                                                                                | The editor approves, 2 revisions, 24 turns or $0.50                                                                   |
| `/research` in the terminal                                                            | Fixed chain: plan, collect, extract, write   | Haiku plans, Sonnet extracts and writes                      | None; code reads the sources                                                                                                                                | The last step, or a plan that is invalid twice                                                                        |
| Voice, `/api/voice`                                                                    | Fixed steps: ask, then file                  | Task triage: small                                           | None                                                                                                                                                        | A request is filed, after 2 questions at most                                                                         |
| Document approval                                                                      | Event-driven workflow                        | Task extract: small                                          | None                                                                                                                                                        | Stored, rejected, expired or failed                                                                                   |
| Reminders (daily, 09:00 UTC) and watch (hourly)                                        | Scheduled workflow                           | None                                                         | None                                                                                                                                                        | Every notice is written                                                                                               |
| Sync (every 15 minutes, or on request) and reconciliation (every night, or on request) | Scheduled workflow                           | None                                                         | None                                                                                                                                                        | The changed tickets, the requests and the contacts are stored. Reconciliation stops after it has compared every issue |

WorkBot is a hybrid: each part uses the pattern with the fewest moving parts that fits its task. A chat question needs an unknown number of lookups in one conversation, so one agent with a step limit is enough. Research is one agent too, with a dollar limit. It reads untrusted web pages, so it may open only the documents a customer may read: a hostile page can't make it leak the others (D17). A document always takes the same steps and may wait days for a person, so code fixes the order and Inngest holds the wait. Voice and `/research` have known steps, so code orders them too.

## Data

- **Postgres** holds everything shared (`src/lib/schema.ts`): `requests` and their `reports`, `recordings` and `documents`; `inbox` and `notifications`; `memories`, `notes`, `prompts`, `traces` and `chunks`; `tickets`, `contacts`, `syncs`, `sync_log` and `filings`; `cache` and `cache_reads`. Without `DATABASE_URL`, an embedded Postgres in `.data/pg` stands in.
- **`tickets` and `contacts`** hold one shape for every source: the issues of one GitHub repository, WorkBot's requests, and the people in documents and on issues. A webhook, a pull every 15 minutes and a nightly reconciliation keep the issues fresh. The rules in `content/rules.rules` and the customer's own clean each record as it is stored. [The data layer](data-layer.md) has the flow, the numbers and the limits.
- **GitHub** is reached through its MCP server, and its webhook calls `/api/webhooks/github`. `filings` has one row per write to GitHub, so a repeated call can't write twice. [Integrations](integrations.md) has the flow.
- **`inbox.bytes`** keeps each uploaded file, so a retried step can read it again. The other upload paths keep only the extracted record.
- **`vendors` and `locations`** are generated from descriptions, with their pages and routes. [Config-first design](config.md) says how to add one.
- **`content/knowledge/`** is the source of the policies and guides, versioned in git. `chunks` is its search index, rebuilt with `pnpm knowledge:index`.
- **`content/eval/`** holds the eval cases and `scoreboard.jsonl`, the recorded runs that `/admin/evals` shows.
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
| Tasks chat, research, summarize, extract, triage and read   | Small, then large: `claude-haiku-5-5`                           | 0.10 / 0.50                          |
| Task generate                                               | Large, then small: `claude-sonnet-5-5`                          | 2.00 / 10.00                         |
| Task judge, in the evals only                               | Large, with no fallback: `claude-sonnet-5-5`                    | 2.00 / 10.00                         |
| `/research` extract and write steps                         | `claude-sonnet-5-5` (`gpt-5.4` on OpenAI)                       | 2.00 / 10.00 (2.50 / 15.00)          |
| `/research` plan step, and the terminal chat                | The provider's first model: `claude-haiku-5-5` (`gpt-5.4-mini`) | 0.10 / 0.50 (0.75 / 4.50)            |
| `pnpm explain`                                              | `claude-haiku-5-5`                                              | 0.10 / 0.50                          |
| The terminal chat, only when `--model` or `/model` names it | `claude-opus-5-5`                                               | 4.00 / 20.00                         |
| `find` by meaning, only with `VOYAGE_API_KEY`               | `voyage-3.5`                                                    | Not listed in the code, not traced   |

Example, by arithmetic: a chat reply that uses 6,000 input and 400 output tokens costs $0.0008 on Haiku and $0.016 on Sonnet, before cache discounts. A document takes 2 calls and about $0.0006: `pnpm extract:eval` reads 30 for about 2 cents. On Haiku a token read from the prompt cache costs 0.1 of the input price, and one written costs 1.25. The analyst stops at $0.50 of its own calls, and `browse_site` calls come on top. `/admin/traces` shows actual spend for the app, the workflows, `pnpm chat`, `pnpm eval` and `pnpm routes`; the other terminal scripts aren't traced.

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
- **The small model first, except for dashboards**, because the evals show no gap that pays for 17 to 20 times the cost, at the price of trusting evals that are easy for both sizes. `pnpm routes` measures the models, and `pnpm eval` a prompt before it gets traffic.
- **History in the browser over a transcript table**, because it needs no storage and no owner before sign-in exists, at the price of losing it with the browser and having nothing to audit.
- **Inngest over work inside the request**, because a review can take days, at the price of one more service and of steps that can run twice. Each step has at most one insert, placed last, so only a failure right after it can write a duplicate.
- **Our own loop for the analyst over a framework**, because it already has the limits we need and Inngest handles the waits, at the price of starting a killed agent run again. [The same agent on 3 frameworks](frameworks.md) has the numbers, and `pnpm frameworks` repeats them.
- **An in-memory rate limit over a shared one**, because it needs no service, at the price of a separate count in each server process.

## Reliability

**Limits and guards that exist**

- Every route that takes a body caps its size. Agents stop at the limits in the first table; only the analyst and the explainer have a dollar limit. A tool result is cut at 10,000 characters.
- Model calls are retried: 2 times by the AI SDK, 3 in the terminal chat. Workflow steps are retried 3 times; a document whose step still fails is marked `failed` with the error.
- A call that fails with an outage, an overload or a rate limit goes to the task's next model at once, in the web app, the workflows and the scripts that name a task. The retries wrap the whole chain. A stream that has started is never moved.
- `read_url` refuses private addresses, reads 512 KB at most and stops after 10 s. Web text is marked as untrusted.
- In the web chat, the investigation and the terminal, `read_url` keeps a page for an hour per tenant ([cache.ts](../src/lib/cache.ts)) and starts its answer with the time it was fetched. An older page still answers, whatever its age, while a new one is fetched, and it stays if that fetch fails. The evals read without a cache.
- The hourly watch writes a notice to ops when over 10% of at least 10 calls failed in an hour, or a day's spend passes $5 (`ALERT_DAILY_DOLLARS`).
- `/admin/prompts` can't change anything on production.

**When a service is down**

| Service                                           | What happens                                                                                                                                                                                                                                                                                        | Fallback                                                 |
| ------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------- |
| **Model provider**                                | One model down: the task's next model answers. All of Anthropic down: after 3 tries the chat says it can't reach its model and offers to try again; voice, message intake, dashboards and research fail, and workflow documents end as `failed`. The chat's summary and memory steps can be skipped | Another Anthropic model; **none** for the whole provider |
| **Postgres**                                      | Requests, inbox, dashboards and admin data fail; `/api/health` answers 503. The chat goes on with the prompt in the code and no memories; `find` fails, but `ls`, `cat` and `grep` read the files                                                                                                   | **None** for stored data; the chat runs reduced          |
| **Inngest**                                       | An inbox upload fails and its files are discarded. Waiting runs and schedules stop. The other two upload paths still work                                                                                                                                                                           | **None**                                                 |
| Voyage AI                                         | Without a key, or without embeddings on every chunk, `find` matches words. In an outage it warns and matches words too. If the first index is built during one, `find` stays on words until `pnpm knowledge:index` runs                                                                             | Yes                                                      |
| Browser for `browse_site`                         | One more try in a new browser, then the page's plain text                                                                                                                                                                                                                                           | Yes                                                      |
| GitHub's MCP server                               | `find_ticket` and `/admin/tickets` answer from the last copy, and the page shows its age. A write fails, and the same key can be tried again                                                                                                                                                        | The copy, for reading                                    |
| PostHog, which counts steps of the request funnel | The event is dropped after 2 s at most. Nothing the user does fails                                                                                                                                                                                                                                 | Not needed                                               |
| Brave Search, a web page                          | The tool returns an error and the model goes on                                                                                                                                                                                                                                                     | The model adapts                                         |

## Audit against the architecture principles

Counted on 2026-12-28 at commit `6968a40`, before any change of Day 26. The files exclude tests, fixtures and eval code, except where a row says otherwise.

| Principle                     | What WorkBot does                                                                                                            | Files                                                                                                        | Deploys                                                       | Failure modes                                                                                                              |
| ----------------------------- | ---------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| No microservices              | One app holds the pages, the API and the workflow steps. The public site is a second app                                     | The site: 18 files with its tests, 8 of them setup and instructions outside `src`, around a page of 49 lines | 2 deployables instead of 1                                    | The site's link is fixed when it is built, so a new app address needs a rebuild                                            |
| No document database          | One Postgres. 8 `jsonb` columns hold what a model shapes: findings, scenes, records, scores                                  | Nothing                                                                                                      | Nothing                                                       | Nothing                                                                                                                    |
| No RAG by default             | Agents search and read files with `find`, `ls`, `cat` and `grep`. Embeddings are optional, inside `find`                     | 2 only for the index: `embeddings.ts` and `cli/index-knowledge.ts`                                           | A `pnpm knowledge:index` run after each edit of the documents | `find` searches the old text until that run                                                                                |
| No layered services           | Routes and actions call plain functions in `src/lib`, which hold the SQL. No controller, service or repository class         | No pass-through files. A request field like `priority` is still named in 18                                  | Nothing beyond the app's own                                  | A field added in one place and forgotten in another                                                                        |
| No agents that run agents     | 2 designs do: the analyst with 2 specialists, and the explainer with 3 subagents. No eval has compared either with one agent | 2: `investigate.ts`, 363 lines and 3 prompts; `explainer.ts`, 436 lines and 4 prompts                        | Nothing                                                       | A specialist that stops early leaves a gap in the report. The analyst may spend $0.50, and each specialist call $0.20 more |
| Configuration for what varies | Routes, chat prompt versions and the knowledge base are configuration. The customer is not                                   | 9 for a new customer                                                                                         | 1, plus a new prompt version added by hand                    | A missed file still names the old company, and no test looks for the name                                                  |
| Boring technology             | Next.js, Postgres and Inngest                                                                                                | Nothing in the app. The Day 23 comparison keeps 6 development packages for 2 agent frameworks                | One outside service, Inngest                                  | Inngest down stops uploads to the inbox, waiting runs and schedules                                                        |

### What was counted

- **A new customer: 9 files.** The name is in `explainer.ts`, `investigate.ts` and `top-five.ts`. The teams are in `request-model.ts`, `triage.ts`, `system-prompt.ts` and `cli/eval-generate.ts`. The filing rules are in `documents.ts`, and the sections customers may read in `knowledge-tools.ts`. Renaming the assistant adds 7 files whose prompts or tool descriptions say "WorkBot".
- **A new request field: 18 files, by tracing `priority`.** The shortest path from the form to the database and back to the screen is 7: `schema.ts`, `request-model.ts`, `requests.ts`, and the form, its action, the list and the request page. The other 11 are intake, documents, voice, dashboards, badges and the API routes' analytics.
- **The analyst's delegation: not measured yet.** The $0.0207 for 10 questions in the [retrieval comparison](retrieval-comparison.md) is from 2026-12-21, one day before the specialists were added, so it is the price of one agent on Haiku.

### The largest costs

1. **A new request field**, by files alone: 18. No principle is broken: each file uses the field for its own job.
2. **A new customer**, the largest cost of a broken principle: 9 files, a manual step, and an old name that no test catches.
3. **Delegation**, the only one paid on every run: 7 prompts in 2 files, and a spending limit that grows with each specialist call. Its real price is still to be measured.
4. **The public site**: 8 setup files and a second deploy.

### Four questions

- **How many places does a new field touch?** 18 when it is used everywhere, 7 at least.
- **What happens when a provider is down?** One Anthropic model down: the next one answers. All of Anthropic down: every model call fails. The table under Reliability has the rest.
- **Can one engineer run it all locally?** Yes. `pnpm dev` needs no key and no database server, `pnpm inngest` runs the workflows, and only the model calls need a key.
- **Can an agent regenerate a part from configuration?** The routes, the chat's prompt and the search index, yes. The customer's teams, filing rules and prompts, no: they are in code.

### After the 2 migrations

The table and the counts above are the state before. Day 26 changed the two largest costs of a broken principle.

| Measure                              | Before                       | After                                                                     |
| ------------------------------------ | ---------------------------- | ------------------------------------------------------------------------- |
| Files to change for a new customer   | 9, and 7 more for a new name | 1, `content/customer.json` (since Day 29, a file in `content/customers/`) |
| Source files that name the customer  | 3                            | 0                                                                         |
| Research analyst: agents and prompts | 3 and 3                      | 1 and 1                                                                   |
| `investigate.ts`, lines              | 363                          | 205                                                                       |
| `investigate.test.ts`, lines         | 505                          | 271                                                                       |
| Documents the analyst may read       | Every section                | FAQ and policies                                                          |
| Deployables                          | 2                            | 2                                                                         |
| Files for a new request field        | 18                           | 18, not changed                                                           |

A new customer still needs its own documents, since Day 29 in a folder of its own, and a new version of the chat's prompt, added by hand, because the web chat reads its prompt from the database. The system prompt for the current customer is byte for byte the same as before.

**One agent against several was not fully measured here.** Our run on 2026-12-28, with the script at commit `c39d93a`, stopped when the API credit ran out. The course's run has all 17 cases:

| Design                       | Course: score, dollars and seconds per question | Our run: answers scored, score, dollars per question |
| ---------------------------- | ----------------------------------------------- | ---------------------------------------------------- |
| Large analyst, 2 specialists | 0.73, $0.018, 18 s                              | 7 of 17, 0.89, $0.018                                |
| One agent, large             | 0.71, $0.028, 8 s                               | None                                                 |
| One agent, small             | 0.92, $0.0016, 6 s                              | None                                                 |

The change rests on the course's figures. The rule and its result are in [routing.md](routing.md#one-research-agent-against-several). The live test of the new agent has not run either.

**Kept, with its cost:** the public site as a second deployable (8 setup files), the explainer's 3 subagents (4 prompts, never compared with one agent), and the 18 files of a request field.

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
9. **Retention:** processed files in `inbox` and rows in `traces`, `cache`, `cache_reads` and `sync_log` are never deleted.
