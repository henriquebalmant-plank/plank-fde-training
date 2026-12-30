# AGENTS.md

WorkBot is an enterprise workflow platform, built week by week through Plank's AI FDE course. It is a Next.js 16 app (App Router, React 19, TypeScript, Tailwind CSS 4, shadcn/ui on Base UI) and uses pnpm (never npm or yarn; commit `pnpm-lock.yaml`). The course verifies each day by reading the commits, so keep commits small, focused and honestly described.

## Commands

| Command          | What it does                                                                  |
| ---------------- | ----------------------------------------------------------------------------- |
| `pnpm dev`       | Start the dev server at http://localhost:3000                                 |
| `pnpm check`     | Generated files, lint, format, typecheck, test and build, for the app and `site/`, as cached tasks (`turbo.json`). CI runs this; it must pass. Run one at a time on a machine: several at once make tests time out. `--force` ignores the cache |
| `pnpm lint`      | ESLint, failing on any warning (`--max-warnings 0`)                           |
| `pnpm format`    | Format every file with Prettier                                               |
| `pnpm typecheck` | `next typegen && tsc --noEmit`                                                |
| `pnpm test`      | Vitest, once (`vitest run`). Tests sit beside their file as `name.test.ts(x)`. The video tests need ffmpeg (`brew install ffmpeg`) |
| `pnpm test:live` | Live tests (`*.live.test.ts`) on the real APIs with `.env.local` keys; costs money. Run after changing `src/lib/providers.ts` or an SDK version. |
| `pnpm inngest`   | Start Inngest's dev server, which runs the durable workflows, with its dashboard at http://localhost:8288. Needs `pnpm dev` running |
| `pnpm chat`      | Chat with WorkBot in the terminal; `/help` lists its commands                 |
| `pnpm explain` | Answer a customer's question from the policies with three agents: `pnpm explain '<question>'`. Runs on Haiku with this machine's Claude Code sign-in |
| `pnpm generate` | Write the code of each entity in `content/entities/`. `pnpm generate:check` fails when a file differs from its description |
| `pnpm rule "<what it should do>" [--approve]` | Ask the model for one cleaning rule and show what it would change. `--approve` then asks, and adds it to the customer's file. 1 or 2 Haiku calls. Stop `pnpm dev` first when `DATABASE_URL` is unset |
| `pnpm knowledge:index` | Rebuild the knowledge base's search index in the database. Run it after editing `content/knowledge/`; stop `pnpm dev` first when `DATABASE_URL` is unset |
| `pnpm compare:retrieval` | Answer 10 questions from the 5 best sections and with the research analyst, with tokens and dollars for both. Costs a few cents; the marks are in `docs/retrieval-comparison.md` |
| `pnpm scrape <url> [--pages n]` | Print the suppliers on a web page as JSON. Each page is one Haiku call, under a cent |
| `pnpm extract <file or url> [--as invoice\|email\|letter\|job]` | Print the record in a document as JSON, with a confidence per field and the fields to check. Reads text, HTML, PDFs and images. Without `--as` it classifies first. Each step is one Haiku call, up to 3 if a reply doesn't fit |
| `pnpm extract:eval` | Classify and extract the 30 documents in `content/eval/documents`, and compare them with `expected.json`: a Markdown table, then the kinds and fields right. 60 Haiku calls, under 4 cents. Needs Chrome |
| `pnpm eval [--task chat\|extract\|triage\|all] [--runs n] [--only kind\|id] [--prompt name@version] [--smoke] [--gate] [--record] [--report file]` | Score a task on its cases in `content/eval/`: a Markdown table with the mean, spread and last reason per case, then the overall mean, the hard failures and the smallest change that isn't noise. `chat`, the default, scores a version of the system prompt. Run it before a version gets traffic. Defaults: the live version with the most traffic, 2 runs. `--only` takes a kind (a document's type, a message's team) or a case's id, and `--smoke` runs the small marked set. `--gate` exits 1 on a hard failure, a mean under 0.7 or a run that didn't finish, and warns of a fall that noise doesn't explain. `--record` adds a line per task to `content/eval/scoreboard.jsonl` and needs a clean checkout; `--report` writes the result as Markdown. A task costs a few cents at most. Extract needs Chrome. The calls are in the traces under `eval` |
| `pnpm eval:generate --task chat\|triage\|extract --count n` | Write candidate eval cases to `content/eval/candidates/`, which git ignores. Review each one before you copy it into `content/eval/`. chat: one per `faq` and `policies` document. triage: the n newest requests, only from a database on this machine, and n written messages. extract: n documents with their records. Haiku, about a cent a task |
| `pnpm eval:calibrate [--collect n]` | Check the evals' judge against a person. `--collect 20` writes 20 chat replies to `content/eval/labels.json`; a person scores each from 0 to 1 in `human`, never an agent. Without the flag the judge scores the same replies: a row each, then "Agreement k of n" and its average offset. Set `DATABASE_URL=memory://`. About 10 cents for both |
| `pnpm routes [--task chat\|extract\|triage] [--provider anthropic\|openai] [--runs n]` | Compare the routes: run the evals of 3 tasks on both sizes of each provider. Prints a Markdown table with the mean score, its deviation, dollars per case and p95. A provider without a key says "no key". The calls are in the traces under `routes`. Every task once on Anthropic costs about 60 cents, and triage alone about 4 cents. Extract needs Chrome |
| `pnpm frameworks [--only langgraph\|claude\|openai] [--topic id] [--thread id]` | Run the research agent on LangGraph.js, the Claude Agent SDK and the OpenAI Agents SDK, on the 5 questions in `content/eval/topics.json`: a Markdown table with a row per run and a total per framework. Reports go to `.data/frameworks/`. 15 Haiku runs, about 7 cents. `--thread` needs `--only langgraph`, `--topic` and a `postgres://` `DATABASE_URL`; start a stopped run again with the same flags and it continues |
| `pnpm browse --start <url> "<task>"` | Do a task in the installed Chrome from screenshots. Each step is one Haiku call with an image, 20 steps at most |
| `pnpm video <file> [--every n] [--ask "<question>"]` | Print a timeline of a recording, and answer a question about it, from a frame every 2 seconds, 90 at most. 8 frames per Haiku call, about a cent for 90. Needs ffmpeg |
| `pnpm sync:commands` | Write OpenCode's commands in `.opencode/commands/` from the skills in `.claude/skills/`. Run it after changing a skill |
| `node scripts/fleet.mjs <command>` | Run the agent fleet: `file docs/fleet-tasks.md [--dry-run]` files one issue per task, `dispatch --local 6 --cloud 12` starts agents, `status` prints the board, `merge --batch 6` reviews and merges the ready pull requests, `run` repeats those 3 until every task is merged, and `report` prints the numbers. After each batch it runs `pnpm check` and the evals' gate. Give each fleet its own `--base release/<day>` and `--label <name>`, on every command. `report <.fleet.json> --json` writes `content/eval/fleet.json` for `/admin/evals` |
| `pnpm build`     | Production build                                                              |

`site/` is the public site: a second Next.js app, the pnpm workspace package `workbot-site`, on port 3001 (`pnpm --filter workbot-site dev`). `pnpm check` covers it too; root `pnpm build` and `pnpm dev` still cover only the app. See `site/AGENTS.md`.

Add a shadcn/ui component with `pnpm dlx shadcn@latest add <name>`, then run `pnpm format`, because shadcn writes files without semicolons.

Claude Code tools live in `.claude/`: the skills `/component <Name>`, `/api-route <name> [methods]`, `/pre-deploy` and `/pr-review [n]`; the reviewer subagents `bug-hunter`, `performance-reviewer`, `security-reviewer` and `brief-reviewer` (which checks the change against the criteria of the issue it closes), which `/pr-review` runs in parallel; and a PostToolUse hook in `settings.json` that runs Prettier on every file Claude edits or writes.

Some folders have their own `AGENTS.md` with rules for the files in them: `src/app/api/AGENTS.md` for API routes, `content/knowledge/AGENTS.md` for the knowledge base and `site/AGENTS.md` for the public site. Read it before working there.

## One policy for 3 CLIs

Claude Code, the Codex CLI and OpenCode follow the same policy. Each reads it from its own files, so change all three together; `pnpm test scripts` fails when they disagree.

| What | Claude Code | Codex CLI | OpenCode |
| --- | --- | --- | --- |
| Instructions | `CLAUDE.md`, one line that imports the `AGENTS.md` beside it | `AGENTS.md`, nested ones too | `AGENTS.md`, and the files under `instructions` in `opencode.jsonc` |
| Permissions | `.claude/settings.json` | `.codex/config.toml`, profile `workbot` | `permission` in `opencode.jsonc` |
| MCP servers | `.mcp.json` | `[mcp_servers.<name>]` in `.codex/config.toml` | `mcp` in `opencode.jsonc` |
| Skills | `.claude/skills/<name>/SKILL.md` | the same files, through the link `.agents/skills`, and listed in `.codex/config.toml` | the same files, and `/name` from `.opencode/commands/` |

- Write a rule in an `AGENTS.md`, never in a `CLAUDE.md`. A new nested `AGENTS.md` needs a `CLAUDE.md` of one line, `@AGENTS.md`, beside it and an entry under `instructions` in `opencode.jsonc`.
- After changing a skill, run `pnpm sync:commands`. It writes `.opencode/commands/`; never edit those files. Use `$ARGUMENTS` in a skill, never `$0` or `$1`: each CLI numbers them differently.
- Codex reads `.codex/config.toml` only in a project you have trusted. Claude Code applies the allow list only after you trust the workspace once in an interactive session.
- Never put a secret in a config file, and never read `.env.local`. Name the environment variable instead.

## Company brain

`brain/` holds what stays true from task to task: the product, the decisions behind it, the customer and the house style. Read the index, `brain/README.md`, first, then only the notes the task needs. Name the note you relied on in your answer or commit, such as "D4 in `brain/architecture/decisions.md`". It is for people and coding agents; `content/knowledge/` holds the customer's documents, which WorkBot's assistant answers from.

## Committing, pushing and pull requests

- Run `pnpm check` before every commit that will be pushed, and again right before every `git push`. Push only if it passes; if it fails, fix the cause and rerun it.
- Review your own diff (`git diff origin/main...HEAD`) right after the change works locally, in the same pass, before opening the pull request. Fix what you find, then run `pnpm check` again. The user may also run `/codex:review --wait --base origin/main --scope branch` for a second opinion; agents can't start it, and nothing waits on it.
- Ask the user before opening any pull request and before merging any pull request. Each one needs its own yes; an earlier approval doesn't carry over.
- Open pull requests with exactly `gh pr create --fill`, so the title and body come from the commits. Write commit messages with that in mind.
- Merge only after the pull request's `Lint, format, typecheck, test, build` job and the Vercel build have both run and passed. No failures yet is not a pass: if a check hasn't started (for example during a GitHub Actions outage), wait or ask the user.
- Record the time from creating the branch to merging in the pull request's description.

## Conventions every change must follow

**Where files go**

- `src/app/`: route files (`page.tsx`, `layout.tsx`, `route.ts`, `loading.tsx`, `error.tsx`), plus any component that only one route uses, kept beside that route.
- `src/components/ui/`: shadcn/ui components. They are generated; restyle with props and `className` rather than editing them.
- `src/components/`: components shared by more than one route.
- `src/lib/`: non-UI code such as data access, helpers and `config.ts`.
- `public/`: static files served as-is.
- Import with the `@/` alias (`@/components/ui/button`), not long relative paths.

**Server Components by default**

A Server Component renders on the server and sends no JavaScript to the browser. Every component is one unless its file starts with `"use client"`. Add `"use client"` only when a component needs state, effects, event handlers or browser APIs, and put it on the smallest leaf that needs them, not on a page or layout. Fetch data in Server Components and pass it down as props.

**Every model call names a task**

`content/defaults.json` gives 8 tasks their routes, such as `anthropic/small`. A customer's `settings` may replace them, and `ROUTES` puts one first (`src/lib/settings.ts`). The app takes a model with `modelFor(task)` from `@/lib/models`, a script from `cli/models.ts`. A model that can't be reached falls back to the task's next route (`src/lib/fallback.ts`), so price a call with `answeredBy(response.modelId, model.modelId)`. `OUTAGE=<provider or model id>` rehearses that on your machine. Never write a model id at a call site: ids and prices are in `src/lib/providers.ts`. Three run on their own choice: `cli/chat.ts`, `src/lib/research.ts` and `cli/explain.ts`.

**The customer is configuration**

A file in `content/customers/` holds what differs between customers: the company, the assistant's name, the teams, where each kind of document is filed, who gets security and HR matters, the knowledge folder and `settings` over the defaults. `CUSTOMER` picks the file, and a build serves that one customer. `src/lib/customer.ts` parses it at load, so a bad file fails at startup. Read `customer` from there and never write these facts in code. Only the server and `cli/` may load it: a Client Component gets teams and names as props. See `docs/config.md` and D20 in `brain/architecture/decisions.md`.

**Entities are generated**

A file in `content/entities/` describes an entity, and `pnpm generate` writes its table, module, route, page and tests. Never edit a file whose header says it is generated: change the description, or the template in `src/lib/entity-generator.ts`. A field added after release also needs an `alter table` at the end of `src/lib/schema.ts`.

**Tickets go through 3 tools**

`src/lib/mcp.ts` is the client for MCP servers, `src/lib/github.ts` the connection to GitHub's and the tools the model sees, and `src/lib/tickets.ts` the copy in Postgres. Read tickets from the copy. Make every write to an outside system through `once()`, under a key, with a last line that names the key and a `dry_run`. Never give the model the vendor's own tools, or one that closes, reassigns or deletes. The web chat gets no ticket tools. The repository is public: use invented content in tests and trials. See D18 in `brain/architecture/decisions.md`.

**Outside records take one shape**

`src/lib/unified.ts` has the one `Ticket` and the one `Contact`, with a mapping per source. A new system gets a new mapping there, never a table of its own. Store them only with `upsertTickets`, `upsertTicket` and `upsertContact`, which run the rules and refuse an older version of a ticket. A cleaning rule is a line in `content/rules.rules`, or in the customer's `.rules` file when it names a team, not an `if` in the code. Read a slow outside source through `cached()` in `src/lib/cache.ts`, and tell the user the time it returns. See `docs/data-layer.md` and D19 in `brain/architecture/decisions.md`.

**One module reads `process.env`**

`src/lib/config.ts` is the only file that reads `process.env`. It starts with `import "server-only"`, reads each variable by its literal name, throws when it loads if a value is missing or invalid, and exports typed values on `config`, with fallbacks for running on your machine. Everything else imports from `@/lib/config`. A Client Component that needs a public value gets it as a prop from a Server Component. Never put secrets in `NEXT_PUBLIC_` variables, because Next.js copies their values into the browser bundle at build time. Keep real values in `.env.local` (gitignored), document each variable in `.env.example`, and list each one that the app reads in `turbo.json`. `CUSTOMER` is read in 2 other places: `src/lib/customer.ts`, because the scripts load it, and `next.config.ts`, which fixes it for the build. The exceptions are the MCP server entry points in `mcp/` and the terminal scripts in `cli/`: Claude Code starts the MCP servers as plain Node processes (`.mcp.json`), and `pnpm chat` runs `cli/chat.ts` the same way, outside Next.js, where `config.ts` can't load, so they read their own variables. `pnpm explain` runs `cli/explain.ts` as plain Node too; it reads no key, and removes `ANTHROPIC_API_KEY` so that the Agent SDK uses the Claude Code sign-in. `pnpm knowledge:index` runs `cli/index-knowledge.ts` the same way as `pnpm chat`, and reads `DATABASE_URL` and `VOYAGE_API_KEY`. `pnpm compare:retrieval` runs `cli/compare-retrieval.ts` that way too, and also reads `ANTHROPIC_API_KEY`; `pnpm eval` runs `cli/eval.ts` and reads the same three, and so does `pnpm eval:calibrate`, which runs `cli/eval-calibrate.ts`. `pnpm routes` runs `cli/routes.ts` and reads those too, and `OPENAI_API_KEY`. `pnpm eval:generate` runs `cli/eval-generate.ts` and reads `DATABASE_URL` and the variables in `cli/models.ts`. `pnpm rule` runs `cli/rule.ts` and reads `DATABASE_URL` and the variables in `cli/models.ts`. `pnpm generate` runs `cli/generate.ts` and reads none. `pnpm scrape` runs `cli/scrape.ts`, `pnpm extract` runs `cli/extract.ts`, `pnpm extract:eval` runs `cli/extract-eval.ts`, `pnpm browse` runs `cli/browse.ts` and `pnpm video` runs `cli/video.ts` that way, and each reads only the variables in `cli/models.ts`. Every script that calls a model, except `chat` and `explain`, takes its model from `cli/models.ts`, which reads `ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, `ROUTES` and `OUTAGE`. The code they load from `src/lib/` (`knowledge.ts`, `embeddings.ts`, `providers.ts`, `session.ts`, `system-prompt.ts`, `explainer.ts`, `scrape.ts`, `document-model.ts`, `documents.ts`, `extract.ts`, `web.ts`, `browser-agent.ts`, `browser-proxy.ts`, `video.ts`, `tracing.ts`, `prompts.ts`, `ai-tools.ts`, `eval.ts`, `routing.ts`, `fallback.ts`, `eval-documents.ts`, `same.ts`, `triage.ts`, `customer.ts`, `sections.ts`, `mcp.ts`, `github.ts`, `tickets.ts`, `sync-log.ts`, `unified.ts`, `rules.ts`, `cache.ts`, `settings.ts`, `teams.ts`, `rule-language.ts`, `rule-proposal.ts`, `entity-model.ts`, `entity-generator.ts`) must not import `server-only` or `@/lib/config`. The MCP servers themselves live in `src/mcp/` and take their dependencies (such as the query function) as parameters so tests can pass fakes.

`pnpm frameworks` runs `cli/frameworks.ts` as plain Node too, and reads `ANTHROPIC_API_KEY`, `BRAVE_SEARCH_KEY`, `VOYAGE_API_KEY` and `DATABASE_URL`. The code it loads from `src/lib/frameworks/` gets keys and URLs as options, and must not import `server-only` or `@/lib/config` or read `process.env`.

## Cost policy

I'm paying for this course myself, so keep costs at zero wherever the course allows.

- Follow the course's instructions exactly; don't add features or services it doesn't ask for.
- Prefer free tiers and the course's own fallbacks (leave optional keys like OpenAI, Brave and Voyage unset).
- Before anything that costs money (a paid plan, cloud resources, paid API calls beyond live tests and evals), tell me the estimated cost and ask first.
- Use the course's small model (claude-haiku-5-5) for live tests unless the day needs another.
- Ask before installing any tool; use Homebrew for command-line tools.
- After a day is verified, remind me to turn off anything that keeps billing (scheduled CI, Inngest Cloud functions, cloud resources).

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->
