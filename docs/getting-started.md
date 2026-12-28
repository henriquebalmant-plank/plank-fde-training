# Getting started

From a fresh clone to a running WorkBot. No step up to [What needs more](#what-needs-more) needs a key or costs money.

## Install

| Tool         | Version                            | How                                                              |
| ------------ | ---------------------------------- | ---------------------------------------------------------------- |
| Node.js 26   | pinned in `.nvmrc`                 | With nvm, `nvm install` in the repository; or from nodejs.org    |
| pnpm 12.26.0 | `packageManager` in `package.json` | `npm install --global pnpm@12.26.0`, or see pnpm.io/installation |
| ffmpeg       | any recent one                     | `brew install ffmpeg` (macOS) or `sudo apt-get install ffmpeg`   |

ffmpeg, which includes ffprobe, is needed by the video tests, so `pnpm test` and `pnpm check` fail without it.

Use pnpm only, never npm or yarn, for the project's packages. In the repository:

```sh
pnpm install
```

This installs the app and the public site in `site/`.

## Start the app

```sh
pnpm dev
```

Open http://localhost:3000. You don't need a `.env.local` file or a database server: with `DATABASE_URL` unset, the app keeps its data in an embedded database in `.data/pg`. http://localhost:3000/api/health shows that the server is up.

The public site is a second app, on http://localhost:3001:

```sh
pnpm --filter workbot-site dev
```

## Check it

```sh
pnpm check
```

It runs lint, the format check, the typecheck, the tests and the build, then the same kind of check for the site. CI runs it on every pull request. It needs no key, and the tests use an in-memory database. The build downloads fonts from Google, so it needs a network connection.

While you work, run one part at a time: `pnpm lint`, `pnpm format`, `pnpm typecheck` or `pnpm test`.

## What works with no key

- Filing a request with the form, listing and filtering requests, and changing a status.
- Reading the policies, and the admin pages.
- The workflows' dev server, `pnpm inngest`, with its dashboard at http://localhost:8288. Keep `pnpm dev` running beside it. Uploading to `/admin/inbox` and running the reminders there need it. Reading an uploaded document also needs a model key.
- `pnpm knowledge:index` without `VOYAGE_API_KEY`, which indexes the knowledge base for search by words.

You don't have to run `pnpm knowledge:index` before the first search: a search on an empty index builds it. Run it after editing `content/knowledge/`, because a search doesn't rebuild an index that already has content.

## What needs more

### Keys

Copy `.env.example` to `.env.local` and uncomment what you need. The file says what each variable is for. Never commit `.env.local`, and restart `pnpm dev` after changing it.

| Variable                                      | What it turns on                                                                                                             | Costs money |
| --------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- | ----------- |
| `ANTHROPIC_API_KEY`                           | The chat, voice, filing a request from a document, Investigate, recordings, the document workflow and most terminal commands | Yes         |
| `OPENAI_API_KEY`, with `CHAT_PROVIDER=openai` | The same features of the web app, on OpenAI. In `pnpm chat`, use `--provider openai`                                         | Yes         |
| `VOYAGE_API_KEY`                              | Search by meaning. Run `pnpm knowledge:index` after setting it                                                               | Can         |
| `BRAVE_SEARCH_KEY`                            | The chat's web search. Reading a URL works without it                                                                        | Yes         |
| `POSTHOG_KEY`                                 | Product analytics. Unset, no event is sent                                                                                   | Can         |
| `DATABASE_URL`                                | Your own Postgres with the pgvector extension, in place of `.data/pg`                                                        | No, locally |

The site needs no key. To point its links somewhere other than your local app, copy `site/.env.example` to `site/.env.local` and set `WORKBOT_APP_URL`.

### Commands that cost money

Each of these calls a paid model. `AGENTS.md` describes their arguments and estimates the cost of several.

| Command                  | Needs                                                                                  |
| ------------------------ | -------------------------------------------------------------------------------------- |
| `pnpm chat`              | `ANTHROPIC_API_KEY` or `OPENAI_API_KEY`. Each message costs                            |
| `pnpm explain`           | A Claude Code sign-in, not a key. It counts against that account                       |
| `pnpm compare:retrieval` | `ANTHROPIC_API_KEY`                                                                    |
| `pnpm eval`              | `ANTHROPIC_API_KEY`                                                                    |
| `pnpm scrape`            | `ANTHROPIC_API_KEY`                                                                    |
| `pnpm extract`           | `ANTHROPIC_API_KEY`                                                                    |
| `pnpm extract:eval`      | `ANTHROPIC_API_KEY` and Chrome                                                         |
| `pnpm browse`            | `ANTHROPIC_API_KEY` and Chrome                                                         |
| `pnpm video`             | `ANTHROPIC_API_KEY` and ffmpeg                                                         |
| `pnpm test:live`         | `ANTHROPIC_API_KEY`, Chrome and ffmpeg. Run it only after changing providers or an SDK |

With `DATABASE_URL` unset, only one process can open `.data/pg`: stop `pnpm dev` before `pnpm chat`, `pnpm explain`, `pnpm knowledge:index`, `pnpm compare:retrieval` or `pnpm eval`.

### Chrome

Install Google Chrome itself (google.com/chrome): the code asks for it by name, so another Chromium build isn't enough. `pnpm browse`, `pnpm extract:eval` and some live tests need it. Investigate uses it to work a web page, and without it gets only the page's text. `pnpm test` doesn't need it.

### ffmpeg

Besides the tests, `pnpm video` and attaching a recording to a request use it. The app offers that upload only on your machine.

## Coding agents

Read `AGENTS.md` for the project's rules. `.mcp.json` configures MCP servers, all optional:

- `github` reads `GITHUB_MCP_PAT` from the shell that starts your agent, not from `.env.local`.
- `database` needs `DATABASE_URL` set to a Postgres server, because it can't open `.data/pg`.
- `posthog` needs `POSTHOG_PROJECT_ID` and `POSTHOG_PERSONAL_KEY`.
- `linear` and `figma` ask you to sign in.
