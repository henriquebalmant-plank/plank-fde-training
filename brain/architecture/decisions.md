# Decisions

Numbered in the order they were made, from Day 5. Cite one by its number. When a decision is reversed, add the new one at the end and mark the old one **Superseded by D<n>**, with the date. Never delete or renumber an entry.

## D1: Postgres for shared data, embedded when unset

- **Date:** 2026-12-09 (Day 5)
- **Decided:** Requests, and later every shared record, live in Postgres. Without `DATABASE_URL`, an embedded Postgres in `.data/pg` stands in, and tests use one in memory.
- **Why:** On Vercel each route kept its own in-memory list, so a request filed on the form didn't show elsewhere.
- **Cost:** A database to host, and two drivers to keep working alike.
- **To reverse:** Rewriting [db.ts](../../src/lib/db.ts) and every query in `src/lib`, and moving the data. Expensive.

## D2: The database connection enforces read-only access for agents

- **Date:** 2026-12-09 (Day 5)
- **Decided:** The database MCP server is read-only because its connection is, not because a prompt says so.
- **Why:** A prompt can be talked out of a rule. A connection can't.
- **Cost:** An agent can't fix data through it, even when that would help.
- **To reverse:** Changing how [mcp/database.ts](../../mcp/database.ts) connects. Cheap to do, but it lets any of the 3 CLIs write to the database.

## D3: Two model providers, Anthropic by default

- **Date:** 2026-12-14 (Day 6)
- **Decided:** Model calls can go to Anthropic or OpenAI. The terminal chat uses the interface in [providers.ts](../../src/lib/providers.ts), and the web app uses the AI SDK.
- **Why:** One setting changes the provider, and no other code touches a provider's SDK.
- **Cost:** Features that only one provider has need a second path. The OpenAI path is tested offline only, because no key is set.
- **To reverse:** Removing one provider's code and setting. Cheap.

## D4: Haiku for everything by default

- **Date:** 2026-12-21 (Day 8). **Superseded in part by D15**, 2026-12-23: dashboards and research moved to Sonnet, and `CHAT_MODEL` is gone. Haiku first still holds for the other tasks, except the evals' judge since **D16**, 2026-12-28.
- **Decided:** The main and small models are both Haiku 5.5, on production too. Only the `/research` command in the terminal uses Sonnet, for 2 of its steps.
- **Why:** It costs a twentieth of Sonnet per token, and the course is self-funded.
- **Cost:** Weaker answers on hard questions. `pnpm eval` measures them.
- **To reverse:** Setting `CHAT_MODEL`. Cheap for the code; each reply then costs about 20 times more on Sonnet.

## D5: The browser keeps the conversation, the server keeps facts

- **Date:** 2026-12-21 (Days 8 and 10)
- **Decided:** Chat history stays in `localStorage`. The server stores only short facts per visitor, in `memories`.
- **Why:** It needs no transcript table and no owner before sign-in exists.
- **Cost:** History is lost with the browser, and there is nothing to audit.
- **To reverse:** A table, an owner for each row and a retention period, which all need sign-in (WB-21). Medium.

## D6: The knowledge base is Markdown in git, read with file tools

- **Date:** 2026-12-21 (Day 13)
- **Decided:** Documents live in `content/knowledge/`. Agents use `find`, `ls`, `cat` and `grep` on them, and Postgres holds only a search index.
- **Why:** A change to a policy is reviewed like code, and an agent can read a whole section instead of a fragment.
- **Cost:** 13 times the tokens of a top-5 search for the same score, 9 of 10, in [the comparison](../../docs/retrieval-comparison.md). Editing needs a commit and `pnpm knowledge:index`.
- **To reverse:** Pointing the agents at the top-5 search, which exists in [top-five.ts](../../src/lib/top-five.ts). Medium. Moving the documents out of git costs more.

## D7: Customer-facing agents read only faq and policies

- **Date:** 2026-12-21 (Day 13)
- **Decided:** The web chat and the policy explainer can't open the `manuals`, `it` and `people` sections. The limit is in the tools, not the prompt.
- **Why:** Their answers can reach customers, and the other sections are internal.
- **Cost:** The chat can't answer an employee's question about a scanner or the VPN.
- **To reverse:** Changing the sections passed to [the knowledge tools](../../src/lib/knowledge-tools.ts). Cheap, but wait for sign-in, so WorkBot knows who is asking.

## D8: The analyst delegates to two specialists

- **Date:** 2026-12-22 (Day 15). **Superseded by D17**, 2026-12-28.
- **Decided:** The research analyst asks a knowledge specialist and a web specialist, and sees only their answers. Each has its own limit on steps, dollars and time.
- **Why:** It keeps private documents and untrusted web pages in separate contexts.
- **Cost:** More model calls. The analyst can spend $0.50, and each specialist call $0.20 on top.
- **To reverse:** Giving the analyst the specialists' tools in [investigate.ts](../../src/lib/investigate.ts), as on Day 11. Medium, and it mixes web text with private documents again.

## D9: A person decides on a doubtful document

- **Date:** 2026-12-23 (Day 18)
- **Decided:** In the document inbox, a field with no confidence score, or one under 0.7, stops the document until a person approves or rejects it. After 3 days it expires and files nothing.
- **Why:** A wrong invoice amount costs more than a wait, and silence is not an approval.
- **Cost:** A person's time, and up to 3 days. The other two upload paths don't wait yet.
- **To reverse:** Removing the wait in [document-approval.ts](../../src/inngest/document-approval.ts). Cheap to do, but it breaks a promise to the customer.

## D10: Inngest runs anything that waits, retries or repeats

- **Date:** 2026-12-23 (Day 18)
- **Decided:** The document approval, the daily reminders and the hourly watch are Inngest functions, served from `/api/inngest`.
- **Why:** A run survives a deploy and can wait for days without a process.
- **Cost:** One more service that can fail, and steps that can run twice.
- **To reverse:** Rewriting the workflows in [src/inngest](../../src/inngest) for another engine, and draining the runs that wait. Expensive.

## D11: Traces in our own table, without content

- **Date:** 2026-12-23 (Day 19)
- **Decided:** Each model call adds a row to `traces`: name, model, tokens, dollars, time and the error's name. Prompts and replies are left out.
- **Why:** It needs no outside service, and the table holds nothing personal.
- **Cost:** A bad answer can't be read back from its trace.
- **To reverse:** Sending the same calls to a tracing service from [tracing.ts](../../src/lib/tracing.ts). Cheap. Storing content needs a retention rule first.

## D12: The chat's prompt is versioned in the database

- **Date:** 2026-12-23 (Day 19)
- **Decided:** The web chat reads its prompt from `prompts`, and each version gets a share of the visitors. On production the page is read-only until sign-in exists.
- **Why:** Two versions can be compared on real traffic without a deploy.
- **Cost:** The live prompt can differ from the one in the code.
- **To reverse:** Reading [system-prompt.ts](../../src/lib/system-prompt.ts) again, which is already the fallback. Cheap.

## D13: One policy and one brain for 3 coding CLIs

- **Date:** 2026-12-23 (Day 21)
- **Decided:** Claude Code, the Codex CLI and OpenCode follow the same `AGENTS.md` files, permissions, MCP servers and skills, and read this folder. A test fails when their configurations disagree.
- **Why:** An agent then behaves the same whichever CLI runs it, and the best one can be chosen per task.
- **Cost:** Three configuration files to change together, in formats that move between versions.
- **To reverse:** Deleting `.codex/`, `.opencode/`, `opencode.jsonc` and the test. Cheap.

## D14: No agent framework in the product

- **Date:** 2026-12-28 (Day 23)
- **Decided:** The research analyst keeps our own loop in [agent.ts](../../src/lib/agent.ts), and the web chat keeps the AI SDK's. The Claude Agent SDK stays in `pnpm explain`. LangGraph.js is the first choice for an agent that must resume in the middle of a run.
- **Why:** WorkBot already has what a framework would add: limits on steps, dollars and time in the loop, and waits for a person in Inngest. [The same agent on 3 frameworks](../../docs/frameworks.md) showed no gain worth a dependency: 1.5 s and $0.0006 per run between them at most, with equally correct reports.
- **Cost:** We maintain the analyst's loop ourselves, and a killed agent run starts again from the beginning.
- **To reverse:** Moving one agent at a time to the version in `src/lib/frameworks/`, which uses the same tool format. Moderate: tracing and the dollar limit have to be rebuilt there.

## D15: One routing table per task

- **Date:** 2026-12-23 (Day 24). **Superseded in part by D16**, 2026-12-28: the judge runs on Sonnet, with no fallback. **Superseded in part by D17**, 2026-12-28: research starts on Haiku.
- **Decided:** Every AI SDK call names a task, and [routing.ts](../../src/lib/routing.ts) gives each task its models in order. The small model is first where the evals show no gap. Dashboards and research start on Sonnet. The next model answers when one can't be reached.
- **Why:** [The measurements](../../docs/routing.md) put Haiku within 0.02 of Sonnet on chat, extraction and triage, for a sixteenth of the cost or less. One table makes a change of model one line, checked by the compiler.
- **Cost:** Both models of every task are Anthropic's, so an outage of the provider still stops WorkBot. Dashboards and research cost 20 times as much per token as on Haiku, unless `ROUTES` moves them back.
- **To reverse:** Setting `ROUTES` for a task, without a code change. Cheap. Removing the table means naming a model again at every call.

## D16: Evals as the development loop

- **Date:** 2026-12-28 (Day 25)
- **Decided:** A change to a prompt, a model or a tool is measured on the eval cases before it merges. Code checks first: a forbidden phrase, a missing tool call or a wrong document kind scores 0. Sonnet judges the rest of the chat, with no fallback, and a person's scores check the judge with `pnpm eval:calibrate`. This replaces the judge's row in D15, "One routing table per task", and is an exception to D4, "Haiku for everything by default".
- **Why:** The chat runs on Haiku, and a model can be kind to its own work. A fallback to Haiku would bring that back without a sign in the score. A judge nobody has compared with a person gives a number nobody can trust. In [the first comparison](../../docs/routing.md) it agreed on 20 of 20 replies, but the person gave all of them full marks, so it says nothing about bad replies.
- **Cost:** Sonnet costs 20 times Haiku per token. An outage of Sonnet stops the chat's evals. A person has to score replies by hand, again whenever the judge or its rules change. The evals measure what WorkBot does, not what its prompt says: in a test pull request (#295) the gate failed a prompt with looser sources, but passed one without the safety rules, because Haiku still refused in every case. The tests in [system-prompt.test.ts](../../src/lib/system-prompt.test.ts) guard the text of those rules, so a change that removes one of them needs a person's review.
- **To reverse:** Setting `ROUTES=judge=anthropic/small`, or the row in [defaults.json](../../content/defaults.json). Cheap for the code, but scores from two judges can't be compared.

## D17: One research agent, and the customer in one file

- **Date:** 2026-12-28 (Day 26)
- **Decided:** Two changes, chosen by [the audit](../../docs/architecture.md#audit-against-the-architecture-principles). The research analyst is one agent on Haiku that holds the document and web tools itself. This replaces D8, "The analyst delegates to two specialists", and the research row of D15, "One routing table per task". The customer's name, teams, filing rules and readable sections are in one file, `content/customer.json` then and [content/customers/](../../content/customers) since D20, and the code reads them from there.
- **Why:** In the course's run of 17 questions, one small agent scored 0.92 at $0.0016 a question, and the analyst with specialists 0.73 at $0.018. That is above the smallest change that isn't noise, 0.13. A new customer took 9 files and now takes 1.
- **Not proven here:** our own run stopped when the API credit ran out. It scored only the old design, at 0.89 on 7 of the 17 questions, so the gain may be smaller than the course's. The new agent has no score and no live test on this repository yet.
- **Cost:** One agent now reads web pages and documents in the same context, so it may open only `faq` and `policies`, as in D7. It can't answer from `manuals`, `it` and `people`. The customer file reached the browser until D20.
- **Kept:** the public site as a second deployable, for 8 setup files, and the explainer's 3 subagents, for 4 prompts. The explainer is the next delegation to measure.
- **To reverse:** Restoring [investigate.ts](../../src/lib/investigate.ts) and its callers from the commit before `7d538bd`, and the research row in [defaults.json](../../content/defaults.json). Medium. Do it if a full run here puts the specialists ahead by more than noise. The customer file is cheap to keep, and has no reason to go back.

## D18: The vendor's MCP server for tickets, with our own copy

- **Date:** 2026-12-30 (Day 27)
- **Decided:** WorkBot reaches a customer's system through the vendor's own MCP server where one exists, and through an integration platform for the long tail. Tickets are GitHub issues. WorkBot copies them into Postgres every 15 minutes, and the terminal chat gets 3 tools: find, file and comment. Every write takes a key and can be a dry run.
- **Why:** GitHub's server needed only a token, and the vendor maintains it. The copy answers when the token or GitHub fails. A model that sees 3 tools instead of 11 can't close or reassign a ticket. A key makes a repeated call safe. [The comparison](../../docs/integrations.md) says what was measured and what comes from documentation.
- **Cost:** We own the sync and its gaps: a deleted issue stays in the copy, and nothing raises an alert when the token expires. Every write carries the name of the token's owner. The tool descriptions have no eval score, because the API had no credit. Composio and Nango were never run, so their columns are their own claims.
- **To reverse:** Unsetting `GITHUB_TOKEN` turns it off. Cheap. Removing it means reverting the code, and dropping `tickets`, `syncs` and `filings`.

## D19: One shape, three ways in, and rules as data

- **Date:** 2026-12-30 (Day 28)
- **Decided:** Tickets and contacts from every source go through a mapping into one shape, and keep the source's own record. A webhook brings a change in seconds, a pull every 15 minutes brings what it missed, and a nightly reconciliation compares everything. The cleaning rules are a table, in `content/rules.json` then and in [a language of their own](../../docs/config.md#add-a-rule) since D20, and each change they make is recorded on the row. A cached page always states when it was fetched.
- **Why:** The webhook alone loses deliveries, and the pull alone can't see a deletion. A rule in a table can be read and changed without touching code, and the record says which rule set a value. [The data layer](../../docs/data-layer.md) has the flow and the limits.
- **Cost:** The copy holds one repository. The rules match words, not meaning, so a ticket can go to the wrong team. The scheduled sync wakes the database every 15 minutes. Nothing deletes old rows in the logs or the cache.
- **To reverse:** Pausing `sync` and `reconcile` in Inngest stops the copying. Cheap. Going back to the code of Day 27 needs the `number` column of `tickets` restored, because the migration dropped it.

## D20: Configuration in levels, a language for rules, and generated entities

- **Date:** 2026-12-30 (Day 29)
- **Decided:** What differs between customers is a file per customer, over product defaults and under the environment, and one function decides which value wins. A build serves one customer. The rules are written in a small language with a grammar, and a model may propose one that a person approves. An entity's table, schemas, route, page and test are generated from a description, and nobody edits them by hand. The check runs as a cached task graph. The repository stays one deployable, as in D17.
- **Why:** A second customer, Harbor Dental, needs no code change. A line with a grammar is easier to compare and for a model to write than JSON, and a mistake names its line. A generated entity can't drift from its description, because the check fails when it does. A repeated check with no change takes 0.09 s instead of 37 s. [Config-first design](../../docs/config.md) has the how-to and the measurements.
- **Cost:** Each customer needs its own build and database. The rule language and the generator are ours to maintain: about 970 lines for the generator. A field added to an entity after release needs its `alter table` by hand. A variable the app reads must also be listed in `turbo.json`. The generated pages have no sign-in until Day 30.
- **Not proven here:** no model has answered as Harbor Dental's assistant, and `pnpm rule` hasn't run against the API, because it had no credit. The one rule a model wrote came from a throwaway script that calls the same functions.
- **To reverse:** The rules go back to JSON with `parseRules`, since they are the same objects. Cheap. Generated files are ordinary code: delete the descriptions and the generator, and keep them. Cheap. Going back to one customer in code is medium, and has no reason.
