# Fleet tasks

Day 22's 50 tasks, one agent and one pull request each (WB-124). `node scripts/fleet.mjs file docs/fleet-tasks.md` files each one as an issue. No two tasks change the same file. Line numbers are from commit `aa02083`.

## F-01: Keep the database MCP server read-only when a query turns the setting off

### Goal

`mcp/database.ts:26-34` relies on `default_transaction_read_only`, a session default that any statement can change, on one shared connection. After `set default_transaction_read_only = off`, the next `insert` is stored. A call without parameters also uses postgres.js's simple protocol, which accepts several statements in one string. Run every query in its own read-only transaction, so Postgres refuses the write whatever ran before.

### Acceptance criteria

- [ ] A write after `set default_transaction_read_only = off` is refused. Test "refuses a write after a query turned the read-only default off": the insert rejects with /read-only transaction/ and the table stays empty.
- [ ] One call can't carry two statements. Test "refuses two statements in one query": `set transaction read write; insert into notes values (1)` rejects and no row is written.
- [ ] Reads still work. Test "still returns the rows of a select with parameters": the expected rows come back.
- [ ] A slow query can't hold the only connection. Test "sets a statement timeout inside each transaction": a recording fake sees the timeout set in the transaction before the query runs, and the query sent with `{ simple: false }`.

### Constraints

- Put the logic in `src/mcp/read-only.ts`. It takes a `begin` function as a parameter and calls `tx.unsafe(text, params, { simple: false })` itself, so the test can adapt PGlite to it. `mcp/database.ts` passes postgres.js's `sql.begin`.
- Keep `default_transaction_read_only` as a second guard, the `Query` type and `databaseServer(query)`.
- No top-level await in `mcp/database.ts`. Nothing in `src/mcp/` imports `server-only` or `@/lib/config`. The server still connects only at the first query.
- Change only the files under Changes. Add no package.

### Related code and docs

- Changes: `mcp/database.ts`
- Changes: `src/mcp/read-only.ts`
- Changes: `src/mcp/read-only.test.ts`
- Reads: `src/mcp/database.ts`
- Reads: `src/mcp/database.test.ts`
- Reads: `src/lib/db.ts`

### Test

Create `src/mcp/read-only.test.ts` on an in-memory PGlite and write "refuses a write after a query turned the read-only default off" first. Run `pnpm test src/mcp`.

## F-02: Shorten file bytes and long values in the database MCP server's answers

### Goal

`describe-table` returns `select * … limit 5` as JSON (`src/mcp/database.ts:125-127`), and `toJson` treats only bigint specially. The `inbox` table keeps whole uploads in `bytes`, so a 1 MB file becomes several megabytes of numbers in the agent's context. Show the size of binary values, and cut only strings over 2,000 characters, the longest a request's details can be, saying how long they were.

### Acceptance criteria

- [ ] Bytes show as a size. Test "describe-table shows a file's size, not its bytes": with an `inbox` row of 1,000 bytes, the answer contains `<1000 bytes>` and has under 5,000 characters.
- [ ] A long string is cut. Test "query shortens a long value and says how long it was": `select repeat('x', 50000) as t` gives a value under 2,500 characters that names 50000.
- [ ] Ordinary values don't change. Test "query leaves ordinary values whole": a request's row comes back with its title and details as stored.

### Constraints

- Keep `MAX_ROWS`, `Query`, `databaseServer`, the tool names and the result keys.
- Handle both `Buffer` (postgres.js) and `Uint8Array` (PGlite). `Buffer.toJSON` runs before a `JSON.stringify` replacer sees the value, so convert the values first or read `this[key]`.
- Change only the files under Changes. Add no package.

### Related code and docs

- Changes: `src/mcp/database.ts`
- Changes: `src/mcp/database.test.ts`
- Reads: `src/lib/schema.ts`
- Reads: `mcp/database.ts`

### Test

In `src/mcp/database.test.ts`, write "describe-table shows a file's size, not its bytes" first. Run `pnpm test src/mcp/database.test.ts`.

## F-03: Show PostHog's own reason when it refuses an MCP request

### Goal

`src/mcp/posthog.ts:73-77` reports only the status, such as "PostHog answered 403", and drops the body, where PostHog says which scope the key lacks. A 200 that isn't the expected JSON surfaces a raw parse or type error. Pass on PostHog's `detail`, and say plainly when the answer has the wrong shape.

### Acceptance criteria

- [ ] The reason is in the error. Test "includes PostHog's detail in the error": a 403 with `{ "detail": "API key missing required scope" }` gives text with 403 and that detail, and without the personal key.
- [ ] A long detail is cut. Test "cuts a long detail": a detail of 5,000 characters gives an error under 600 characters.
- [ ] An unexpected answer is explained. Test "reports an answer that isn't the expected JSON": a 200 with HTML and a 200 with `{}` both give `isError: true` and "wasn't the JSON expected".
- [ ] Clients know the tools only read. Test "marks its three tools as read-only": each tool from `listTools` has `annotations.readOnlyHint` true.

### Constraints

- Keep the exports, the URLs and the text of successful answers. Existing tests stay unedited.
- Never put the personal key in a message.
- Change only the files under Changes. Add no package.

### Related code and docs

- Changes: `src/mcp/posthog.ts`
- Changes: `src/mcp/posthog.test.ts`
- Reads: `src/mcp/database.ts`

### Test

In `src/mcp/posthog.test.ts`, write "includes PostHog's detail in the error" first. The file's fake `fetch` always sends JSON, so the HTML case needs its own. Run `pnpm test src/mcp/posthog.test.ts`.

## F-04: Test that both MCP servers start, and name every missing PostHog variable at once

### Goal

No test runs `mcp/database.ts` or `mcp/posthog.ts`, so an import that works only inside Next.js would break both servers with every test green. `mcp/posthog.ts:13-18` also stops at the first missing variable with a stack trace. Report all the missing variables in one line, as `mcp/database.ts` does for its own, and test both entry points as processes.

### Acceptance criteria

- [ ] One run names both variables. Test "posthog names every missing variable without a stack trace": exit code 1, and stderr has `POSTHOG_PROJECT_ID` and `POSTHOG_PERSONAL_KEY` but no line starting with " at ".
- [ ] The database server's message is covered. Test "database asks for a postgres:// URL": exit code 1, and stderr names `DATABASE_URL`.
- [ ] Both servers answer. Test "both servers list their tools over stdio": with made-up values, `listTools` through the MCP SDK's `StdioClientTransport` gives 3 tools from each.

### Constraints

- Start each server with `process.execPath --import tsx <file>` and an explicit environment. Never pass `--env-file` or read `.env.local`.
- The tests make no network call: `listTools` needs none. Close every process, and give these tests a timeout of 30 seconds.
- Don't change `mcp/database.ts`: another task does.
- Change only the files under Changes. Add no package.

### Related code and docs

- Changes: `mcp/posthog.ts`
- Changes: `src/mcp/entrypoints.test.ts`
- Reads: `mcp/database.ts`
- Reads: `.mcp.json`
- Reads: `src/mcp/posthog.ts`

### Test

Create `src/mcp/entrypoints.test.ts` and write "posthog names every missing variable without a stack trace" first. Run `pnpm test src/mcp/entrypoints.test.ts`.

## F-05: Decode web pages in their own charset and refuse Office files

### Goal

`src/lib/web.ts:387` decodes every page as UTF-8, so `café` in ISO-8859-1 arrives as `caf�`. The type check at line 374 looks for "xml" anywhere, which lets a .docx (`application/vnd.openxmlformats-…`) through as text. `decodeEntities` (line 454) reads inherited keys, so `&constructor;` becomes a function's source, and it leaves `&euro;` and `&pound;` as they are. The chat's `read_url`, the scraper and the extractor all use this module.

### Acceptance criteria

- [ ] The declared charset is used. Test "decodes a page in the charset its Content-Type names": bytes `caf\xe9` with `text/html; charset=iso-8859-1` give text containing `café`.
- [ ] An unknown charset falls back to UTF-8. Test "reads a page with an unknown charset as UTF-8": `charset=nope` gives the text and doesn't throw.
- [ ] An Office file is refused. Test "refuses a Word document by its content type": the call rejects with "not a web page".
- [ ] Entities decode safely. Test "decodes currency entities and leaves unknown names alone": `extractText("&euro;5 &pound;3 &constructor;")` is `€5 £3 &constructor;`.

### Constraints

- `application/xhtml+xml`, `application/xml` and `application/json` still pass, and so do types ending in `+xml` or `+json`.
- Keep every export and error message, the address checks, the 512 KB cap and the redirect rules. Existing tests stay unedited.
- Change only the files under Changes. Add no package.

### Related code and docs

- Changes: `src/lib/web.ts`
- Changes: `src/lib/web.test.ts`
- Reads: `src/lib/tools/web.ts`
- Reads: `src/lib/extract.ts`
- Reads: `src/lib/scrape.ts`

### Test

In `src/lib/web.test.ts`, write "decodes a page in the charset its Content-Type names" first, with the file's own fake server or fetch. Run `pnpm test src/lib/web.test.ts`.

## F-06: Approve an explainer reply only when the editor ran last

### Goal

`verdict` in `src/lib/explainer.ts:139-142` trusts the orchestrator's own word: a run with no agent calls that ends in `APPROVED` returns `approved: true`, and `pnpm explain` prints "Approved" over text meant for a customer. Approve only when the trace shows the editor was asked, and the writer wasn't asked again after it. Also read a verdict written in bold.

### Acceptance criteria

- [ ] No editor, no approval. Test "doesn't approve a reply the editor never saw": asking the researcher and the writer, then `APPROVED\nHello.`, gives `approved: false`.
- [ ] A later draft needs another look. Test "doesn't approve when the writer ran after the last editor": researcher, writer, editor, writer gives `approved: false`.
- [ ] A bold verdict counts. Test "reads a bold verdict and strips it from the reply": after an editor's run, `**APPROVED**\n\nHello.` gives `approved: true` and the reply `Hello.`.

### Constraints

- Keep the signature of `explain`, the `Explanation` shape, the prompts and the guardrail.
- Judge by the order of the trace's steps ("asks editor"), not by the editor's text: the scripted editor in the tests returns none.
- If an existing test scripts an approval without an editor, add the editor to its script and say so in the commit.
- Change only the files under Changes. Add no package.

### Related code and docs

- Changes: `src/lib/explainer.ts`
- Changes: `src/lib/explainer.test.ts`
- Reads: `cli/explain.ts`

### Test

In `src/lib/explainer.test.ts`, write "doesn't approve a reply the editor never saw" first, with the file's scripted run. Run `pnpm test src/lib/explainer.test.ts`.

## F-07: Clean line breaks and NUL characters in new requests

### Goal

`NewRequestSchema` (`src/lib/request-model.ts:42-54`) only trims text and caps its length. Postgres refuses a NUL character, so `POST /api/requests` with `"a\u0000b"` fails with a database error. Browsers send a textarea's line breaks as `\r\n`, so details of 1,990 characters with 20 line breaks count as 2,010 and are refused. Normalize both in the schema, before the length checks.

### Acceptance criteria

- [ ] A line break counts once. Test "counts a line break as one character": details of 1,990 characters, 20 of them `\n`, sent with `\r\n`, parse, and the result has `\n`.
- [ ] NUL characters go. Test "removes NUL characters from the title and details": `"a\0b"` parses to `"ab"`.
- [ ] Nothing left is still empty. Test "refuses a title that is only NUL characters": the title's error is "Enter a title."
- [ ] The request is stored. Test "stores a request whose text held a NUL character", in `src/lib/requests.test.ts`: `createRequest` gives `success: true`.

### Constraints

- Keep the messages, the limits and the types `NewRequestInput`, `NewRequest` and `WorkRequest`. Zod 4's `.overwrite()` keeps a string schema's type.
- Client Components import this module: no server code in it.
- Change only the files under Changes. Add no package.

### Related code and docs

- Changes: `src/lib/request-model.ts`
- Changes: `src/lib/request-model.test.ts`
- Changes: `src/lib/requests.test.ts`
- Reads: `src/lib/requests.ts`
- Reads: `src/app/requests/new/actions.ts`
- Reads: `src/app/api/requests/route.ts`

### Test

In `src/lib/request-model.test.ts`, write "counts a line break as one character" first. Run `pnpm test src/lib/request`.

## F-08: Fall back to word search when the embedding service fails

### Goal

`find` in `src/lib/knowledge.ts` awaits `embedder.embed` with no catch (line 300), and so does the first index build (line 293). With a Voyage key set, one failure there makes the chat's search fail, although word search needs no embedding. Fall back to words, and log that it happened.

### Acceptance criteria

- [ ] A failed question still finds sections. Test "falls back to words when the question can't be embedded": on an index with embeddings, a failing `embed` gives `mode: "words"` and the matching section.
- [ ] A failed first build still builds. Test "builds the index without embeddings when the embedder is down": an empty index and a failing embedder give `mode: "words"`, matches, and chunks in the table.
- [ ] A database failure isn't hidden. Test "still reports a database failure": a `db` that rejects makes `find` reject with its error.

### Constraints

- `indexKnowledge` still throws when its embedder fails, so `pnpm knowledge:index` reports it. Only `find` recovers.
- Log one `console.warn` with the error's message, without the question.
- The module can't import `server-only` or `@/lib/config`: the terminal loads it. Existing tests stay unedited.
- Change only the files under Changes. Add no package.

### Related code and docs

- Changes: `src/lib/knowledge.ts`
- Changes: `src/lib/knowledge-search.test.ts`
- Reads: `src/lib/embeddings.ts`
- Reads: `src/lib/knowledge-tools.ts`

### Test

In `src/lib/knowledge-search.test.ts`, write "falls back to words when the question can't be embedded" first, with the file's fake embedder. Run `pnpm test src/lib/knowledge`.

## F-09: Keep the typed prompt when saving a version or a split fails

### Goal

In `src/app/admin/prompts/actions.ts`, `saveSplit` (line 62) and `createVersion` (line 115) let any error out, so a database failure replaces the form with the error page and up to 8,000 typed characters are lost. Return the form's state with an error and the typed values instead.

### Acceptance criteria

- [ ] The typed version survives. Test "gives back the typed version when it can't be saved": with the `prompts` table renamed, `createVersion` returns an `error`, `values` equal to the input, and doesn't call `refresh`.
- [ ] An unknown version is reported. Test "reports a split for a version that doesn't exist": `share-1=50` and `share-7=50` give an `error` and `values`, and the shares stay as they were.
- [ ] The log keeps the text out. Test "doesn't log the prompt's text when saving fails": no `console.error` call contains the typed text.

### Constraints

- Keep `SplitState`, `VersionState` and the refusal on production. Call `refresh()` outside the `try`.
- Show a sentence of our own, such as "The version wasn't saved. Try again.", not the database's message. Restore the renamed table after the test.
- Change only the files under Changes. Add no package.

### Related code and docs

- Changes: `src/app/admin/prompts/actions.ts`
- Changes: `src/app/admin/prompts/actions.test.ts`
- Reads: `src/lib/prompts.ts`
- Reads: `src/app/admin/prompts/version-form.tsx`
- Reads: `src/app/admin/prompts/split-form.tsx`
- Reads: `src/app/settings/actions.test.ts`

### Test

In `src/app/admin/prompts/actions.test.ts`, write "gives back the typed version when it can't be saved" first; `src/app/settings/actions.test.ts` shows how to make the database fail. Run `pnpm test src/app/admin/prompts`.

## F-10: Test that unsigned calls to /api/inngest are refused

### Goal

`src/app/api/inngest/route.ts` says that with a signing key the route refuses a call Inngest didn't sign. No test checks it: `route.test.ts` only counts the functions. If the client fell back to dev mode, anyone could run the workflows. Add the missing test; the code stays as it is.

### Acceptance criteria

- [ ] An unsigned call is refused. Test "refuses an unsigned call when a signing key is set": `POST` to `/api/inngest?fnId=workbot-reminders&stepId=step` with the body `{}` and no signature answers 401.
- [ ] A wrong signature is refused. Test "refuses a call with a wrong signature": the same call with a made-up `x-inngest-signature` answers 401.

### Constraints

- Test only. If the route does accept such a call, change no other file: say so in the pull request, which then stays open for a person.
- Always send the body: without one the SDK answers 401 even with no signing key, and the test would prove nothing.
- Mock `@/lib/config` with the real module's values and a made-up signing key. No network call.
- Change only the files under Changes. Add no package.

### Related code and docs

- Changes: `src/app/api/inngest/route.signing.test.ts`
- Reads: `src/app/api/inngest/route.ts`
- Reads: `src/app/api/inngest/route.test.ts`
- Reads: `src/inngest/client.ts`
- Reads: `src/lib/config.ts`

### Test

Create `src/app/api/inngest/route.signing.test.ts` and write "refuses an unsigned call when a signing key is set" first. To see it fail, take the key out of the mock once. Run `pnpm test src/app/api/inngest`.

## F-11: Answer the health check within 3 seconds when the database hangs

### Goal

`src/app/api/health/route.ts:28` awaits `select 1` with no time limit, so a database that neither answers nor refuses keeps the check waiting. Answer 503 after 3 seconds.

### Acceptance criteria

- [ ] A hanging database gives 503. Test "answers 503 when the database doesn't answer in time": with fake timers and a query that never settles, the status is 503 and `database` is `unreachable`.
- [ ] A quick answer leaves nothing running. Test "leaves no timer behind when the database answers": after a 200, `vi.getTimerCount()` is 0.

### Constraints

- Keep the body's shape, the statuses and `Cache-Control: no-store`.
- A query that rejects after the limit must not become an unhandled rejection.
- Change only the files under Changes. Add no package.

### Related code and docs

- Changes: `src/app/api/health/route.ts`
- Changes: `src/app/api/health/route.test.ts`
- Reads: `src/app/api/health/types.ts`
- Reads: `src/lib/db.ts`
- Reads: `src/app/api/AGENTS.md`

### Test

In `src/app/api/health/route.test.ts`, write "answers 503 when the database doesn't answer in time" first. Run `pnpm test src/app/api/health`.

## F-12: Let a request page reach its error page when Proxy can't read the database

### Goal

For `/requests/<id>`, `isMissing` in `src/proxy.ts:79` queries the database and lets an error out of Proxy, so the request fails before the page and its error page (`src/app/error.tsx`) can run. When the check itself fails, let the request through.

### Acceptance criteria

- [ ] The page gets the request. Test "lets a request page through when the database is unreachable": with `query` rejecting, `isRewrite(response)` is false.
- [ ] The visitor still gets an id. Test "still gives a new browser its visitor id when the database is unreachable": the response sets the `visitor` cookie.

### Constraints

- An unknown id or policy slug still gets the 404 rewrite. Keep the matcher and the import inside the function.
- Log one `console.error`, without the cookie.
- Change only the files under Changes. Add no package.

### Related code and docs

- Changes: `src/proxy.ts`
- Changes: `src/proxy.test.ts`
- Reads: `src/lib/requests.ts`
- Reads: `src/app/error.tsx`
- Reads: `src/app/api/health/route.test.ts`

### Test

In `src/proxy.test.ts`, write "lets a request page through when the database is unreachable" first; `src/app/api/health/route.test.ts` shows how to make `query` fail. Run `pnpm test src/proxy.test.ts`.

## F-13: Let grep search one heading or one section

### Goal

The knowledge base's `grep` tool drops the heading from its path (`src/lib/knowledge-tools.ts:165`), so `policies/refunds#Approval limits` returns lines from the whole document. It also refuses a section such as `policies`, which `ls` accepts. Honour both.

### Acceptance criteria

- [ ] A heading narrows the search. Test "greps only the heading named in the path": every line for `refund` in `policies/refunds#Approval limits` starts with `policies/refunds#Approval limits:`.
- [ ] A section is searched whole. Test "greps one section when the path is a section": every line for path `policies` starts with `policies/`.
- [ ] A wrong heading is explained. Test "lists the headings when grep's heading is wrong": the error contains `policies/refunds#Approval limits`.

### Constraints

- A section the caller may not read gives the same "There is no document at" error as a path that doesn't exist. Existing tests on scope stay unedited.
- Descriptions and errors name no hidden section. `grep` in `src/lib/knowledge.ts` stays as it is: another task changes that file.
- Change only the files under Changes. Add no package.

### Related code and docs

- Changes: `src/lib/knowledge-tools.ts`
- Changes: `src/lib/knowledge-tools.test.ts`
- Reads: `src/lib/knowledge.ts`
- Reads: `content/knowledge/policies/refunds.md`

### Test

In `src/lib/knowledge-tools.test.ts`, write "greps only the heading named in the path" first. Run `pnpm test src/lib/knowledge-tools.test.ts`.

## F-14: Retry a Voyage AI request once

### Goal

`src/lib/embeddings.ts:62-64` throws on the first response that isn't OK, so one 429 or 503 fails a search, or a whole `pnpm knowledge:index` with the batches already paid for. Try once more after a short wait.

### Acceptance criteria

- [ ] A passing failure is retried. Test "tries once more after a 429 or a 5xx": a 429 then a success, and a 503 then a success, each make 2 requests and return the vectors.
- [ ] A refused key isn't. Test "doesn't retry a refused key": a 401 makes 1 request and rejects with "status 401".
- [ ] It gives up after one. Test "gives up after the second failure": two 503s make 2 requests and reject with "status 503".

### Constraints

- Keep the signature `voyage(key, fetch)` and the error messages. The key never appears in an error.
- Wait 2 seconds at most, because a chat may be waiting. Use fake timers in the tests.
- Change only the files under Changes. Add no package.

### Related code and docs

- Changes: `src/lib/embeddings.ts`
- Changes: `src/lib/embeddings.test.ts`
- Reads: `src/lib/knowledge.ts`

### Test

In `src/lib/embeddings.test.ts`, write "tries once more after a 429 or a 5xx" first. Run `pnpm test src/lib/embeddings.test.ts`.

## F-15: Read hour-long, bracketed and text-free lines in a recording's timeline

### Goal

The pattern in `src/lib/recording-model.ts:18-19` misreads times the model sometimes writes. `1:00:05-1:00:20: Long` gives the span `1:00` and the text `05-1:00:20: Long`, `0:00-0:02` gives the text `0:02`, and `[0:00-0:04] A desk.` gets no span. The request page shows these lines.

### Acceptance criteria

- [ ] Hours are read. Test "reads times over an hour": `1:00:05-1:00:20: Long` gives `{ span: "1:00:05–1:00:20", text: "Long" }`.
- [ ] Brackets are read. Test "reads a span in brackets": `[0:00-0:04] A desk.` gives `{ span: "0:00–0:04", text: "A desk." }`.
- [ ] A span alone stays text. Test "keeps a span without text as it is": `0:00-0:02` gives `[{ text: "0:00-0:02" }]`.

### Constraints

- The span keeps its en dash. `formatLength` stays as it is, and the existing cases pass unedited.
- Change only the files under Changes. Add no package.

### Related code and docs

- Changes: `src/lib/recording-model.ts`
- Changes: `src/lib/recording-model.test.ts`
- Reads: `src/lib/video.ts`
- Reads: `src/app/requests/[id]/request-detail.tsx`

### Test

In `src/lib/recording-model.test.ts`, write "reads times over an hour" first. Run `pnpm test src/lib/recording-model.test.ts`.

## F-16: Test that the database connection recovers, and close one whose setup failed

### Goal

`src/lib/db.ts:34-38` promises that a failed connection isn't kept, and no test checks it: breaking that line would keep the app down until a restart. When the schema setup in `openPostgres` fails, its client also stays open. Test the retry and close the failed client.

### Acceptance criteria

- [ ] The next query tries again. Test "tries again after a connection that failed": the first query rejects and the second returns rows.
- [ ] A failed client is closed. Test "closes a connection whose setup failed": the fake client's `end` is called once, and the caller gets the setup's error.
- [ ] Queries share a connection. Test "opens one connection for queries at the same moment": two parallel queries make one `postgres()` call.

### Constraints

- Mock `postgres` and `@/lib/config`; no real server. Delete `globalThis.__workbotDb` between tests.
- Keep the signature of `query`. If `end` fails too, the setup's error is still the one thrown.
- Change only the files under Changes. Add no package.

### Related code and docs

- Changes: `src/lib/db.ts`
- Changes: `src/lib/db.test.ts`
- Reads: `src/lib/config.ts`
- Reads: `src/lib/schema.ts`

### Test

Create `src/lib/db.test.ts` and write "closes a connection whose setup failed" first: it fails today. Run `pnpm test src/lib/db.test.ts`.

## F-17: Answer 413 even when cancelling an oversized body fails

### Goal

`readBytes` (`src/lib/read-body.ts:18`) awaits `reader.cancel()` with no catch. When the stream's cancel fails, the route answers 500 instead of 413. `src/lib/web.ts` already guards the same call.

### Acceptance criteria

- [ ] The limit still wins. Test "returns null when the stream can't be cancelled": with a `cancel` that throws, `readBytes` resolves to `null`.
- [ ] A broken body still fails. Test "still reports a body that breaks off": a stream that errors while it is read makes `readBytes` reject.

### Constraints

- Keep both exports and their return types.
- Change only the files under Changes. Add no package.

### Related code and docs

- Changes: `src/lib/read-body.ts`
- Changes: `src/lib/read-body.test.ts`
- Reads: `src/app/api/requests/route.ts`
- Reads: `src/lib/web.ts`

### Test

In `src/lib/read-body.test.ts`, write "returns null when the stream can't be cancelled" first. Run `pnpm test src/lib/read-body.test.ts`.

## F-18: Test that the browser proxy forwards a form post

### Goal

`src/lib/browser-proxy.ts:31-49` forwards a request's method, headers and body and drops `proxy-connection`. The tests send only GET and CONNECT, so the browser agent's form posts could start arriving empty with every test green. Add the missing tests; the code stays as it is.

### Acceptance criteria

- [ ] The body and status get through. Test "forwards a post with its body and status": the local site receives the posted body, and the client gets the site's 201.
- [ ] The proxy's own header doesn't. Test "doesn't pass proxy-connection on": the site sees no `proxy-connection` header.

### Constraints

- Test only, with servers on 127.0.0.1. Close every server and socket after each test.
- Change only the files under Changes. Add no package.

### Related code and docs

- Changes: `src/lib/browser-proxy.test.ts`
- Reads: `src/lib/browser-proxy.ts`

### Test

In `src/lib/browser-proxy.test.ts`, write "forwards a post with its body and status" first. To see it fail, take out `incoming.pipe(upstream)` once, then put it back. Run `pnpm test src/lib/browser-proxy.test.ts`.

## F-19: Test what analytics logs when PostHog refuses an event

### Goal

When PostHog answers with an error, `src/lib/analytics.tsx` logs `PostHog rejected <event>: HTTP <status>`. With a wrong project key, that line is the only sign that events are lost, and no test covers it. Nor does one check that `track` lets Next.js's control-flow errors through. Add the tests; the code stays as it is.

### Acceptance criteria

- [ ] A refusal is logged. Test "logs the status when PostHog refuses the event": a 401 gives one `console.error` with "HTTP 401", and nothing throws.
- [ ] The log holds no data. Test "logs neither the key nor the event's properties": the logged text has no project key and no request id.
- [ ] Next.js's errors pass. Test "lets Next.js's own errors through": when reading the cookies throws the error of `notFound()`, `track` rejects with it.

### Constraints

- Test only. `fetch` stays mocked: no network call.
- Change only the files under Changes. Add no package.

### Related code and docs

- Changes: `src/lib/analytics.test.tsx`
- Reads: `src/lib/analytics.tsx`
- Reads: `src/lib/visitor.ts`

### Test

In `src/lib/analytics.test.tsx`, write "logs the status when PostHog refuses the event" first. To see it fail, take the log line out once, then put it back. Run `pnpm test src/lib/analytics.test.tsx`.

## F-20: Say why a file of the wrong type, or an empty one, wasn't sent

### Goal

`refusal` in `src/components/file-upload.tsx:41-55` checks only how many files there are and their size. The picker's "All files" option gets around `accept`, and the server then ignores the file: on `/requests/new`, a .docx shows "Reading the document…" and then nothing. Refuse such a file at once, with a message.

### Acceptance criteria

- [ ] A wrong type is refused. Test "refuses a file whose type isn't accepted": `notes.docx` with `accept: ".pdf,image/png"` gives a message containing `notes.docx`.
- [ ] An empty file is refused. Test "refuses an empty file": a file of 0 bytes, with `accept` given, gives a message containing "empty".
- [ ] The three ways to accept work. Test "accepts a match by extension, exact type or wildcard": `a.PDF` for `.pdf`, `image/png` for `image/png` and `video/mp4` for `video/*` give no message.
- [ ] Size alone still works. Test "still accepts files given by size alone": `refusal([{ size: 1 }], {})` gives no message.

### Constraints

- Keep the exports `FileUpload` and `refusal`, and the existing messages word for word. `name`, `type` and `accept` are optional in `refusal`: existing tests pass only `size`.
- `FileUpload` passes its `accept` to `refusal`: static tests can't check that, so check it in the code.
- One bad file refuses the whole choice, as the size limit does.
- Change only the files under Changes. Add no package.

### Related code and docs

- Changes: `src/components/file-upload.tsx`
- Changes: `src/components/file-upload.test.tsx`
- Reads: `src/lib/documents-store.ts`
- Reads: `src/app/requests/new/page.tsx`
- Reads: `src/app/admin/inbox/page.tsx`
- Reads: `src/app/requests/new/actions.ts`

### Test

In `src/components/file-upload.test.tsx`, write "refuses a file whose type isn't accepted" first. Run `pnpm test src/components/file-upload.test.tsx`.

## F-21: Show that a status change is being saved, and block a second press

### Goal

The buttons in `src/app/requests/[id]/status-buttons.tsx` have no pending state: on a slow connection nothing changes after a press, and a second press runs the action again. Use `PendingButton`, as the app's other actions do.

### Acceptance criteria

- [ ] A running change shows. Test "disables the buttons and says it is saving while a change runs": with `useFormStatus` mocked as pending, the HTML has `Saving…` and `disabled=""`.
- [ ] Only the pressed button changes. Test "gives each status its own form": for `current="open"` there are 2 `<form` elements.

### Constraints

- `useFormStatus` covers a whole form, so give each button its own form with `action={setStatus.bind(null, requestId, status)}`. The buttons must still work without JavaScript.
- Keep the component's props. The two existing tests stay unedited, so give the mock a default in `beforeEach`.
- Change only the files under Changes. Add no package.

### Related code and docs

- Changes: `src/app/requests/[id]/status-buttons.tsx`
- Changes: `src/app/requests/[id]/status-buttons.test.tsx`
- Reads: `src/components/pending-button.tsx`
- Reads: `src/components/pending-button.test.tsx`
- Reads: `src/app/requests/[id]/actions.ts`
- Reads: `src/app/admin/inbox/inbox-table.tsx`

### Test

In `src/app/requests/[id]/status-buttons.test.tsx`, write "disables the buttons and says it is saving while a change runs" first, with the mock from `src/components/pending-button.test.tsx`. Run `pnpm test status-buttons`.

## F-22: Show the reminders' messages without a reload

### Goal

On `/admin/inbox`, "Run the reminders now" sends an event and refreshes at once, but the workflow writes to the outbox later. The page keeps refreshing only while a document is moving (`page.tsx:87`), so the new messages wait for a manual reload. After a press, say the reminders are running and refresh for about 15 seconds.

### Acceptance criteria

- [ ] The page says it started. Test "says the reminders are running once they have started": the view with `started` has a `role="status"` element saying new messages will appear below if any are due.
- [ ] It says nothing before that. Test "says nothing before anyone runs them": without `started`, that element is empty and the button reads "Run the reminders now".
- [ ] The refreshing ends. Test "stops refreshing after 15 seconds": the exported helper that times it, run with fake timers, calls `run` a few times and then never again.

### Constraints

- Put the form in a new Client Component, `run-reminders.tsx`, with its view and timing helper exported for the tests. Reuse `pollWhileVisible`.
- `actions.ts`, `poll.ts` and `auto-refresh.tsx` stay as they are. The form still works without JavaScript.
- `PendingButton` may get a status element of its own, so tests must look for this one by its text or id.
- Change only the files under Changes. Add no package.

### Related code and docs

- Changes: `src/app/admin/inbox/page.tsx`
- Changes: `src/app/admin/inbox/run-reminders.tsx`
- Changes: `src/app/admin/inbox/run-reminders.test.tsx`
- Reads: `src/app/admin/inbox/actions.ts`
- Reads: `src/app/admin/inbox/auto-refresh.tsx`
- Reads: `src/app/admin/inbox/poll.ts`
- Reads: `src/inngest/reminders.ts`

### Test

Create `src/app/admin/inbox/run-reminders.test.tsx` and write "says the reminders are running once they have started" first, mocking `./actions` and `next/navigation`. Run `pnpm test src/app/admin/inbox`.

## F-23: Read a number sent as text in a generated chart

### Goal

A model writes the charts' data, and it can send `"6"` for 6. `toPoints` in `src/components/charts.tsx:26-32` turns that into 0, a wrong figure on a dashboard. A point without a label also puts "undefined" in the line chart's accessible name.

### Acceptance criteria

- [ ] Text that is a number counts. Test "reads a number sent as text": a bar chart with `"6"` and `"3"` has `width:100%`, `width:50%` and `>6<`.
- [ ] Other text is still 0. Test "keeps a value that isn't a number at 0": `"n/a"`, `""`, `" "` and `null` show 0, and the HTML has no "NaN".
- [ ] A missing label is empty. Test "doesn't print undefined for a missing label": a line chart with such a point has no "undefined" in its HTML.

### Constraints

- Keep the exports `BarChart`, `LineChart`, `PieChart`, `Timeline`, `Point` and `Tone`. `Number("")` is 0, so treat blank text as broken on purpose.
- Change only the files under Changes. Add no package.

### Related code and docs

- Changes: `src/components/charts.tsx`
- Changes: `src/components/charts.test.tsx`
- Reads: `src/components/generated-ui.tsx`
- Reads: `src/lib/catalog.ts`

### Test

In `src/components/charts.test.tsx`, write "reads a number sent as text" first. Run `pnpm test src/components/charts.test.tsx`.

## F-24: Show stored values as people read them on generated pages

### Goal

A model writes these pages and often copies stored values as they are. `src/components/generated-ui.tsx` turns them into labels only in table cells (`readable`, lines 332-339). A timeline can show `2026-12-21T16:23:14.428Z`, a chart `in_progress` and a metric `12345`, and a table without rows shows only its headers.

### Acceptance criteria

- [ ] Timelines show dates. Test "shows a timeline's stored dates as people read them": the HTML has `Dec 21, 2026` and no `T16:23`.
- [ ] Charts show labels. Test "shows a chart's stored labels as people read them": a bar chart's `in_progress` shows as `In progress`.
- [ ] Metrics group digits. Test "groups the digits of a numeric metric, and leaves text alone": `12345` shows as `12,345`, and `"24%"` stays `24%`.
- [ ] An empty table says so. Test "says when a table has no rows": the HTML has "No rows to show."

### Constraints

- Change a chart's label only when it is exactly a stored team, priority or status. Text such as "21 Dec" stays as written.
- `src/components/charts.tsx` stays as it is: another task changes it. Keep all exports; the test that every component renders before its props arrive must pass.
- Change only the files under Changes. Add no package.

### Related code and docs

- Changes: `src/components/generated-ui.tsx`
- Changes: `src/components/generated-ui.test.tsx`
- Reads: `src/components/charts.tsx`
- Reads: `src/lib/catalog.ts`
- Reads: `src/lib/request-model.ts`

### Test

In `src/components/generated-ui.test.tsx`, write "shows a timeline's stored dates as people read them" first. Run `pnpm test src/components/generated-ui.test.tsx`.

## F-25: Refuse a recording over the upload limit, and wrap long text on a request's page

### Goal

`src/app/requests/[id]/request-detail.tsx` gives the recording upload no `maxBytes`, though `next.config.ts` stops Server Actions at 50 MB: a larger file is sent whole and then fails. On the same page, a long URL in the title or the details runs past the edge of a phone's screen.

### Acceptance criteria

- [ ] The size is checked first. Test "limits a recording to what the server accepts": with `@/components/file-upload` mocked, its `maxBytes` is above 0 and under `50 * 1024 * 1024`.
- [ ] Long words wrap. Test "wraps a long word in the title and the details": the `<h1` tag and the details' `<p` tag both have the class `wrap-anywhere`.

### Constraints

- The 50 MB covers the whole form, so set the file's limit slightly lower, at 49 MB. The upload still shows only with `canAttach`.
- Keep `whitespace-pre-wrap` on the details.
- Change only the files under Changes. Add no package.

### Related code and docs

- Changes: `src/app/requests/[id]/request-detail.tsx`
- Changes: `src/app/requests/[id]/request-detail-limits.test.tsx`
- Reads: `next.config.ts`
- Reads: `src/components/file-upload.tsx`
- Reads: `src/app/requests/[id]/request-detail.test.tsx`

### Test

Create `src/app/requests/[id]/request-detail-limits.test.tsx` and write "limits a recording to what the server accepts" first, mocking `./actions`. Run `pnpm test request-detail`.

## F-26: Put a request's title in the browser tab

### Goal

Every request page is titled "Request" (`src/app/requests/[id]/page.tsx:16-19`), so open tabs and history entries all look the same. Use the request's own title, as the policy pages do.

### Acceptance criteria

- [ ] The tab has the title. Test "titles the page with the request's title": for a request made with `createRequest`, `generateMetadata` gives its title.
- [ ] An unknown id is safe. Test "falls back to Request for an unknown id": the title is `Request` and nothing throws.

### Constraints

- Read the request once per render: wrap `getRequest` in React's `cache` in this file, not in `src/lib/`. Keep `maxDuration` and the loading state.
- Don't put the request's details in the metadata. `pnpm build` must pass: Cache Components has rules for metadata that reads request data, in the Next.js guide listed below.
- Change only the files under Changes. Add no package.

### Related code and docs

- Changes: `src/app/requests/[id]/page.tsx`
- Changes: `src/app/requests/[id]/page.test.tsx`
- Reads: `src/app/policies/[slug]/page.tsx`
- Reads: `src/lib/requests.ts`
- Reads: `node_modules/next/dist/docs/app/api-reference/functions/generate-metadata.md`

### Test

Create `src/app/requests/[id]/page.test.tsx` and write "titles the page with the request's title" first, on the in-memory database, mocking `./request-detail`. Run `pnpm test "requests/[id]/page"`.

## F-27: Wrap long titles in the requests table, and name its rows

### Goal

A title can have 120 characters, and its cell in `src/app/requests/requests-table.tsx:80-87` never wraps, so it can push the other columns out of view. The table has no caption, and no cell is a row's header, so a screen reader reads "Urgent" without saying for which request.

### Acceptance criteria

- [ ] Titles wrap. Test "lets a long title wrap": the title cell's class has `whitespace-normal`.
- [ ] Rows and columns are named. Test "names each row by its title": the title is in a `<th` with `scope="row"`, and there are 5 headers with `scope="col"`.
- [ ] The table has a name. Test "has a caption for screen readers": there is a `<caption` with the class `sr-only`.

### Constraints

- Keep the component's props and both empty states. Give the title column a minimum width, so it isn't squeezed to a few letters.
- `src/components/ui/table.tsx` is generated: style with `className`.
- Change only the files under Changes. Add no package.

### Related code and docs

- Changes: `src/app/requests/requests-table.tsx`
- Changes: `src/app/requests/requests-table.test.tsx`
- Reads: `src/components/ui/table.tsx`
- Reads: `src/app/admin/inbox/inbox-table.tsx`

### Test

In `src/app/requests/requests-table.test.tsx`, write "names each row by its title" first. Run `pnpm test requests-table`.

## F-28: Announce the request form's errors and mark its required fields

### Goal

In `src/app/requests/new/request-form.tsx`, errors appear without being announced, and nothing marks Title, Details and Team as required. Someone using a screen reader submits an empty form and hears nothing.

### Acceptance criteria

- [ ] One announcement covers the errors. Test "announces that fields need fixing": with errors for title and team, exactly one `role="alert"` element says "2 fields need fixing".
- [ ] Each error is tied to its field. Test "links each error to its field": the HTML has `aria-describedby="title-error"` and `id="title-error"`.
- [ ] Required fields are marked. Test "marks title, details and team as required": there are 3 `aria-required="true"`.
- [ ] Typed text stays. Test "keeps what was typed after an error": the title and details in the state's `values` are in the HTML.

### Constraints

- Use `aria-required`, not `required`: the browser's own check would hide the server's messages. For one error, say "1 field needs fixing".
- The form still works without JavaScript. The existing test stays unedited, so give the mock a default in `beforeEach`.
- Change only the files under Changes. Add no package.

### Related code and docs

- Changes: `src/app/requests/new/request-form.tsx`
- Changes: `src/app/requests/new/request-form.test.tsx`
- Reads: `src/app/requests/new/actions.ts`
- Reads: `src/components/recording-question.test.tsx`

### Test

In `src/app/requests/new/request-form.test.tsx`, write "announces that fields need fixing" first, mocking `useActionState` as `src/components/recording-question.test.tsx` does. Run `pnpm test request-form`.

## F-29: Link the admin overview's latest requests to their pages

### Goal

`src/app/admin/overview-content.tsx:69-84` cuts a long title and doesn't link it, so an admin has to look for the request again in `/requests`. Its status badges are all grey, while `/requests` gives each status its own.

### Acceptance criteria

- [ ] Each request links to its page. Test "links each latest request to its page": the HTML has `href="/requests/<id>"` for each of the 5 shown, and none for the sixth.
- [ ] Badges match the list. Test "gives each status the badge it has on the requests list": an open and a done request have different badge classes.

### Constraints

- Use `STATUS_BADGE` from `src/app/requests/request-badges.ts`. Keep the `data-status` cards.
- Existing tests stay unedited. They look for `Request 7<`, so the title is the last text in its link.
- Change only the files under Changes. Add no package.

### Related code and docs

- Changes: `src/app/admin/overview-content.tsx`
- Changes: `src/app/admin/overview-content.test.tsx`
- Reads: `src/app/requests/request-badges.ts`
- Reads: `src/app/requests/requests-table.tsx`

### Test

In `src/app/admin/overview-content.test.tsx`, write "links each latest request to its page" first. Run `pnpm test overview-content`.

## F-30: Tell a typed voice call that the microphone is off and when the call ends

### Goal

When the microphone is refused, `src/components/voice-line.tsx:389-398` swaps the status for a plain paragraph, which isn't announced. "Call ended" shows only for a spoken call, so a typed one ends with the input vanishing.

### Acceptance criteria

- [ ] The switch is announced. Test "announces that the microphone isn't available": for a typed call, "Type instead." is inside a `role="status"` element.
- [ ] The end is said. Test "says a typed call has ended": an ended typed call shows "Call ended" and "Start the call".
- [ ] Not before it ends. Test "doesn't say so while a typed call is on": a typed call in progress has no "Call ended".

### Constraints

- Keep all exports. The transcript's `aria-live` rule is deliberate, as its comment says. Existing tests stay unedited.
- Change only the files under Changes. Add no package.

### Related code and docs

- Changes: `src/components/voice-line.tsx`
- Changes: `src/components/voice-line.test.tsx`
- Reads: `src/lib/voice-model.ts`

### Test

In `src/components/voice-line.test.tsx`, write "says a typed call has ended" first. Run `pnpm test src/components/voice-line.test.tsx`.

## F-31: Announce when a generated page is ready

### Goal

In `src/components/generator.tsx:243-251`, the status element arrives with its text and leaves when the page is done, so some screen readers miss it and none hears that the page is ready. Keep one status element on screen and change its text.

### Acceptance criteria

- [ ] The element stays. Test "keeps one status region in every state": the start, streaming, finished and failed views each have exactly one `role="status"`.
- [ ] The end is announced. Test "says the page is ready once it finishes": a finished view has "The page is ready."
- [ ] A failure isn't "ready". Test "doesn't say ready after a failure": a failed edit has no "The page is ready."

### Constraints

- "The page is ready." is for screen readers only (`sr-only`). "Building the page" and "Updating the page" look as they do today.
- One existing check must change: "offers a change or a new page once a page is on screen" expects no `role="status"`. Make it expect no "Updating the page".
- Keep the exports `finishedPage`, `Generator`, `GeneratorView` and `GeneratorViewProps`.
- Change only the files under Changes. Add no package.

### Related code and docs

- Changes: `src/components/generator.tsx`
- Changes: `src/components/generator.test.tsx`
- Reads: `src/components/generated-ui.tsx`

### Test

In `src/components/generator.test.tsx`, write "says the page is ready once it finishes" first. Run `pnpm test src/components/generator.test.tsx`.

## F-32: Read a field's confidence out with its Check badge

### Goal

In `src/components/document-fields.tsx:31-36`, how sure the model was is only in the badge's `title`, which a keyboard or a phone never shows and a screen reader may skip. Put it in the badge as text for screen readers.

### Acceptance criteria

- [ ] The score is read out. Test "reads the confidence out with the badge": a confidence of 0.55 puts "confidence 55%" in an element with the class `sr-only`.
- [ ] No score, no text. Test "says only Check without a score": a field without one has no "confidence" in its HTML.

### Constraints

- Keep the `title`, and the exports `DocumentFields` and `fieldLabel`.
- `src/app/requests/[id]/request-detail.test.tsx` counts `>Check<` and must pass unedited, so a tag follows "Check" directly.
- Change only the files under Changes. Add no package.

### Related code and docs

- Changes: `src/components/document-fields.tsx`
- Changes: `src/components/document-fields.test.tsx`
- Reads: `src/app/requests/[id]/request-detail.test.tsx`

### Test

In `src/components/document-fields.test.tsx`, write "reads the confidence out with the badge" first. Run `pnpm test document-fields request-detail`.

## F-33: Announce a running action from PendingButton

### Goal

`src/components/pending-button.tsx` swaps its text while an action runs, with no live region. An investigation takes minutes, and someone using a screen reader hears nothing after the press. In the inbox the button's `aria-label` also hides the new text.

### Acceptance criteria

- [ ] The busy text is announced. Test "announces the busy text while the action runs": when pending, a `role="status"` element has "Investigating…".
- [ ] The element is there before. Test "keeps an empty status when nothing runs": otherwise that element is present and empty.
- [ ] A label doesn't hide it. Test "announces it when the button has its own label": with `aria-label="Approve a.pdf"` and pending, the status still has the busy text.

### Constraints

- Put the status beside the button, not inside: other tests look for `Investigate</button>`. It is `sr-only`, so no layout changes.
- Keep the button's `disabled`. If another component's test now finds one status too many, say so in the pull request rather than editing it.
- Change only the files under Changes. Add no package.

### Related code and docs

- Changes: `src/components/pending-button.tsx`
- Changes: `src/components/pending-button.test.tsx`
- Reads: `src/components/file-upload.tsx`
- Reads: `src/app/admin/inbox/inbox-table.tsx`
- Reads: `src/components/recording-question.tsx`

### Test

In `src/components/pending-button.test.tsx`, write "announces the busy text while the action runs" first. Run `pnpm test`: many pages use this button.

## F-34: Add a skip link past the header

### Goal

A keyboard user tabs through every link in the header, on every page, before the content. Put a first link, "Skip to content", in `src/app/layout.tsx`, visible when it has focus.

### Acceptance criteria

- [ ] It comes first. Test "starts with a link to the content": the first `<a` in the layout has `href="#content"`.
- [ ] It has a target. Test "gives the link a target around the page": an element with `id="content"` and `tabindex="-1"` holds the page, and the header is outside it.

### Constraints

- Put the link in the layout, not in `SiteHeader`, whose test lists its links. The new wrapper is `flex flex-1 flex-col`, because pages size themselves as children of the body.
- Check `/`, `/chat` and `/admin` with `pnpm dev`, if you can open a browser: their height must not change.
- Change only the files under Changes. Add no package.

### Related code and docs

- Changes: `src/app/layout.tsx`
- Changes: `src/app/layout.test.tsx`
- Reads: `src/components/site-header.tsx`
- Reads: `src/components/site-header.test.tsx`
- Reads: `src/app/chat/page.tsx`
- Reads: `src/app/admin/layout.tsx`

### Test

Create `src/app/layout.test.tsx` and write "starts with a link to the content" first, mocking `next/font/google` and `next/navigation`. Run `pnpm test src/app/layout.test.tsx`.

## F-35: Announce how many facts are left after forgetting one

### Goal

On `/settings`, a forgotten fact just disappears: `src/app/settings/memories.tsx` announces nothing, and the focus goes with the row. Add a status element that says how many facts WorkBot remembers, and that changes after each one.

### Acceptance criteria

- [ ] It counts. Test "says how many facts there are": 3 memories give a `role="status"` element with "3 facts".
- [ ] One is singular. Test "uses the singular for one": 1 memory gives "1 fact" and not "1 facts".
- [ ] None is said in the same place. Test "says there are none in the same place": with no memories, the status is still the first element and says WorkBot remembers nothing.

### Constraints

- The element is `sr-only` and in the same position with and without memories, so React keeps it and the change is announced.
- Keep the exports `Memories` and `MemoriesHeader`. Existing tests stay unedited.
- Change only the files under Changes. Add no package.

### Related code and docs

- Changes: `src/app/settings/memories.tsx`
- Changes: `src/app/settings/memories.test.tsx`
- Reads: `src/app/settings/page.tsx`
- Reads: `src/app/settings/actions.ts`
- Reads: `src/app/settings/memory-row.tsx`

### Test

In `src/app/settings/memories.test.tsx`, write "says how many facts there are" first. Run `pnpm test src/app/settings`.

## F-36: Test what the Forget buttons show when forgetting fails

### Goal

`src/app/settings/memory-row.tsx` and `forget-all.tsx` say when a fact wasn't forgotten, and no test covers it. If that message were lost, someone would believe a personal fact was erased. Add the tests; the code stays as it is.

### Acceptance criteria

- [ ] One fact's failure shows. Test "says when a fact wasn't forgotten, with a retry": a failed state gives `role="alert"`, "forget this. Nothing changed." and an `aria-label` starting with "Try again:".
- [ ] A retry hides it. Test "hides the failure and disables the button while it retries": failed and pending gives no alert, "Forgetting…" and `disabled=""`.
- [ ] Forgetting everything can fail too. Test "says when forgetting everything failed": `ConfirmForgetAll` shows "forget them. Nothing changed." and "Try again".

### Constraints

- Test only. React writes an apostrophe as `&#x27;`, so match the text around it.
- Change only the files under Changes. Add no package.

### Related code and docs

- Changes: `src/app/settings/forget-failure.test.tsx`
- Reads: `src/app/settings/memory-row.tsx`
- Reads: `src/app/settings/forget-all.tsx`
- Reads: `src/app/settings/memories.test.tsx`
- Reads: `src/components/recording-question.test.tsx`

### Test

Create `src/app/settings/forget-failure.test.tsx` and write "says when a fact wasn't forgotten, with a retry" first, mocking `./actions` and `useActionState`. To see it fail, take the message out once, then put it back. Run `pnpm test src/app/settings`.

## F-37: Show a policy's date like every other date

### Goal

A policy's page shows its date as stored, `2026-08-21` (`src/app/policies/[slug]/page.tsx:40-42`). Requests, documents and memories show `Aug 21, 2026`. The page also has no test.

### Acceptance criteria

- [ ] The date reads like the others. Test "shows the date a policy was updated in words": the HTML has `dateTime="2026-08-21"` and `Aug 21, 2026`.
- [ ] The rest of the page is covered. Test "shows the policy's title, owner and body": the title is in the `<h1`, the team's label shows, and a Markdown heading in the body becomes an HTML one.
- [ ] An unknown policy isn't found. Test "answers not found for an unknown policy": the page rejects when `getPolicy` gives `undefined`.

### Constraints

- Format with `timeZone: "UTC"`: the value is a day, and a zone west of UTC would show the day before.
- Change only the files under Changes. Add no package.

### Related code and docs

- Changes: `src/app/policies/[slug]/page.tsx`
- Changes: `src/app/policies/[slug]/page.test.tsx`
- Reads: `src/lib/policies.ts`
- Reads: `src/app/requests/requests-table.tsx`

### Test

Create `src/app/policies/[slug]/page.test.tsx` and write "shows the date a policy was updated in words" first: mock `@/lib/policies` and render `await PolicyPage({ params })`. Run `pnpm test src/app/policies`.

## F-38: Say what became of rejected and expired documents in the inbox

### Goal

In `src/app/admin/inbox/inbox-table.tsx`, a rejected or expired document has an empty Request cell and still lists fields to check, though nobody can act on it any more. Say what happened, and leave nothing to check.

### Acceptance criteria

- [ ] An expired document is explained. Test "says why an expired document was not filed": the row has "Nobody reviewed it in time. Nothing was filed."
- [ ] A rejected one too. Test "says a rejected document was not filed": the row has "Nothing was filed."
- [ ] Neither needs checking. Test "leaves nothing to check once a document is closed": rejected and expired items with `review: ["tax"]` don't show "Tax".
- [ ] The table has a name. Test "has a caption for screen readers": there is a `<caption` with the class `sr-only`.

### Constraints

- Don't name the time limit: the workflow owns it. The review buttons and their labels stay as they are.
- Change only the files under Changes. Add no package.

### Related code and docs

- Changes: `src/app/admin/inbox/inbox-table.tsx`
- Changes: `src/app/admin/inbox/inbox-table.test.tsx`
- Reads: `src/lib/inbox-model.ts`
- Reads: `src/inngest/document-approval.ts`

### Test

In `src/app/admin/inbox/inbox-table.test.tsx`, write "says why an expired document was not filed" first. Run `pnpm test inbox-table`.

## F-39: Give the error page a reference people can report

### Goal

`src/app/error.tsx` shows the same text for every error. In production Next.js hides the message and gives a `digest`, which finds the error in the server's log, but the page never shows it. The page also isn't announced, `/api/health` is plain text, and there is no test.

### Acceptance criteria

- [ ] The reference shows. Test "shows the reference that matches the server log": an error with `digest: "123"` gives "Reference: 123".
- [ ] Nothing leaks. Test "shows no reference without one, and never the message": for `new Error("secret")` the HTML has neither "Reference" nor "secret".
- [ ] People can act. Test "announces the failure and offers a retry": the HTML has `role="alert"`, "Try again" and `href="/api/health"`.

### Constraints

- Keep the `retry` prop: this version of Next.js passes it. `error` is `unknown`, so check its shape before reading `digest`.
- Link to `/api/health` with a plain `<a>`: it isn't a page.
- Change only the files under Changes. Add no package.

### Related code and docs

- Changes: `src/app/error.tsx`
- Changes: `src/app/error.test.tsx`
- Reads: `src/components/site-footer.tsx`
- Reads: `node_modules/next/dist/docs/app/api-reference/file-conventions/error.md`

### Test

Create `src/app/error.test.tsx` and write "shows the reference that matches the server log" first. Run `pnpm test src/app/error.test.tsx`.

## F-40: Confirm that a prompt's split or new version was saved

### Goal

On `/admin/prompts`, both forms show errors and nothing on success: after "Save split" the button returns to normal and nothing says it worked. Confirm it, in `split-form.tsx` and `version-form.tsx`.

### Acceptance criteria

- [ ] A saved split is confirmed. Test "says the split was saved": when `useActionState` returns a new `{}`, a `role="status"` element says "Split saved."
- [ ] So is a new version. Test "says a version was added": the same, with "Version added."
- [ ] Not otherwise. Test "says nothing on the first view or after an error": with the initial state, a state with `error` or, in the version form, a state with `errors`, neither text shows.

### Constraints

- Both actions return `{}` on success. Keep each form's initial state in a constant, and tell a success by a state that is another object and has neither `error` nor `errors`.
- `PendingButton` may get a status element of its own, so tests look for these texts, not for the absence of `role="status"`.
- `actions.ts` stays as it is: another task changes it. The read-only view on production still shows no form.
- Change only the files under Changes. Add no package.

### Related code and docs

- Changes: `src/app/admin/prompts/split-form.tsx`
- Changes: `src/app/admin/prompts/version-form.tsx`
- Changes: `src/app/admin/prompts/form-feedback.test.tsx`
- Reads: `src/app/admin/prompts/actions.ts`
- Reads: `src/app/admin/prompts/prompt-versions.test.tsx`
- Reads: `src/components/recording-question.test.tsx`

### Test

Create `src/app/admin/prompts/form-feedback.test.tsx` and write "says the split was saved" first, mocking `./actions` and `useActionState`. Run `pnpm test src/app/admin/prompts`.

## F-41: Name the two rows of request filters for screen readers

### Goal

In `src/app/requests/request-filters.tsx:61-87`, both rows start with a link called "All", and nothing ties "Team:" or "Status:" to its links. Two links at once also say they are the current page.

### Acceptance criteria

- [ ] Each row has a name. Test "names each row as a group": there are 2 `role="group"`, each with an `aria-labelledby` that matches the id of its label.
- [ ] A filter isn't a page. Test "marks a chosen filter as current, not as the page": the HTML has `aria-current="true"` and no `aria-current="page"`.

### Constraints

- The test file's helper `links()` looks for `aria-current="page"`, so change it with the component. The other tests stay unedited.
- Keep `requestsHref`, the order of the links and how they look.
- Change only the files under Changes. Add no package.

### Related code and docs

- Changes: `src/app/requests/request-filters.tsx`
- Changes: `src/app/requests/request-filters.test.tsx`
- Reads: `src/app/requests/page.tsx`

### Test

In `src/app/requests/request-filters.test.tsx`, write "names each row as a group" first. Run `pnpm test request-filters`.

## F-42: Name each table on the traces page

### Goal

`src/app/admin/traces/traces-report.tsx` shows up to three tables under headings, but no table has a name, so a screen reader's list of tables can't tell them apart.

### Acceptance criteria

- [ ] Each table has its heading's name. Test "names each table by its heading": for `tenants`, `prompts` and `latest`, a `<table` tag has `aria-labelledby` with that id, and an `<h2` has the id.
- [ ] Every header has a scope. Test "gives every column and row a header": every `<th` tag has a `scope`.

### Constraints

- `Table` passes its props to `<table>`, so `src/components/ui/table.tsx` stays as it is.
- A visitor's whole id never reaches the page: render only what `trace-view.ts` gives.
- Change only the files under Changes. Add no package.

### Related code and docs

- Changes: `src/app/admin/traces/traces-report.tsx`
- Changes: `src/app/admin/traces/traces-report.test.tsx`
- Reads: `src/app/admin/traces/trace-view.ts`
- Reads: `src/components/ui/table.tsx`

### Test

In `src/app/admin/traces/traces-report.test.tsx`, write "names each table by its heading" first. Run `pnpm test traces-report`.

## F-43: Fail a Vercel build of the public site without WORKBOT_APP_URL

### Goal

`site/src/lib/config.ts` falls back to `http://localhost:3000` everywhere. A deploy without `WORKBOT_APP_URL` passes its build and sends every visitor of "Open WorkBot" to their own machine. Require the variable in Vercel's production and preview builds; its `development` environment keeps the fallback.

### Acceptance criteria

- [ ] Your machine needs nothing. Test "falls back to localhost on your machine": without either variable, `config.appUrl` is `http://localhost:3000/`.
- [ ] Vercel needs it. Test "requires WORKBOT_APP_URL on Vercel": with `VERCEL_ENV` as `production` or `preview` and no URL, loading the module rejects with /WORKBOT_APP_URL/.
- [ ] A bad URL is refused. Test "refuses a relative or non-http URL": `/app` and `ftp://x.example` reject.
- [ ] A good one is used. Test "returns the configured URL": `https://app.example.com` gives `https://app.example.com/`.

### Constraints

- `config.appUrl` stays a string. A build without `VERCEL_ENV`, such as CI's, still passes.
- Read each variable by its literal name. Say in `site/.env.example` that Vercel builds need it.
- Change only the files under Changes. Add no package.

### Related code and docs

- Changes: `site/src/lib/config.ts`
- Changes: `site/src/lib/config.test.ts`
- Changes: `site/.env.example`
- Reads: `site/AGENTS.md`
- Reads: `src/lib/config.ts`
- Reads: `src/lib/config.test.ts`

### Test

Create `site/src/lib/config.test.ts` and write "requires WORKBOT_APP_URL on Vercel" first, with `vi.stubEnv`, `vi.resetModules` and a dynamic import. Run `pnpm --filter workbot-site test`.

## F-44: Add a not-found page to the public site

### Goal

`site/src/app/` has no `not-found.tsx`, so an unknown address shows Next.js's default page, with no product name and no way back. Add one like the app's.

### Acceptance criteria

- [ ] It says so and links home. Test "says the page doesn't exist and links home": the HTML has one `<h1` with "Page not found", and `href="/"`.
- [ ] It has its own title. Test "sets its own title": `metadata.title` contains "Page not found" and "WorkBot".

### Constraints

- The site has no shadcn/ui and imports nothing from the app. Use the site's own colors and keep it a Server Component.
- Change only the files under Changes. Add no package.

### Related code and docs

- Changes: `site/src/app/not-found.tsx`
- Changes: `site/src/app/not-found.test.tsx`
- Reads: `site/AGENTS.md`
- Reads: `site/src/app/page.tsx`
- Reads: `src/app/not-found.tsx`

### Test

Create `site/src/app/not-found.test.tsx` and write "says the page doesn't exist and links home" first. Run `pnpm --filter workbot-site test`.

## F-45: Describe the public site to link previews

### Goal

`site/src/app/layout.tsx:10-14` sets only a title and a description, so a link shared in Slack or LinkedIn depends on what each service guesses. Add Open Graph and Twitter card metadata.

### Acceptance criteria

- [ ] Previews get the page's words. Test "describes the page for link previews": `metadata.openGraph` has the site name "WorkBot", type `website`, and the page's title and description.
- [ ] The card is plain. Test "uses a summary card without an image": `metadata.twitter.card` is `summary`, and there are no images.
- [ ] The page keeps its language. Test "sets the page language": the rendered layout has `lang="en"`.

### Constraints

- Keep today's title and description, and write each once in the file.
- No image, canonical address or new variable: the repository doesn't hold the site's address.
- Change only the files under Changes. Add no package.

### Related code and docs

- Changes: `site/src/app/layout.tsx`
- Changes: `site/src/app/layout.test.tsx`
- Reads: `site/AGENTS.md`
- Reads: `site/src/app/page.tsx`

### Test

Create `site/src/app/layout.test.tsx` and write "describes the page for link previews" first, mocking `next/font/google` and `./globals.css`. Run `pnpm --filter workbot-site test`.

## F-46: Correct the read-only OpenCode command and add the fleet to the agentic guide

### Goal

`docs/agentic-development.md` gives a command for asking OpenCode a question "with no way to write", but it denies only `bash`, and `opencode.jsonc` allows `edit`. The guide also predates `scripts/fleet.mjs`. Fix the command, and add a short section on the fleet: its commands, and what it leaves to a person.

### Acceptance criteria

- [ ] The command can't write. Test "denies edits and shell in the OpenCode check": the JSON in the guide's `OPENCODE_CONFIG_CONTENT` has `edit` and `bash` as `deny`.
- [ ] The fleet's commands are there. Test "names every fleet command": the guide has `file`, `dispatch`, `status`, `merge`, `run` and `report`, each after `scripts/fleet.mjs`, and each is in the usage comment of that script.
- [ ] The Codex profile is real. Test "names a Codex profile that exists": the profile in the guide's commands is in `.codex/config.toml`.

### Constraints

- Keep the table of the first 3 tasks and its measurements. Don't state results of the fleet: they aren't measured yet.
- Never run `scripts/fleet.mjs`: read it.
- Change only the files under Changes. Add no package.

### Related code and docs

- Changes: `docs/agentic-development.md`
- Changes: `docs/agentic-development.test.ts`
- Reads: `opencode.jsonc`
- Reads: `.codex/config.toml`
- Reads: `scripts/fleet.mjs`
- Reads: `brain/README.md`

### Test

Create `docs/agentic-development.test.ts` and write "denies edits and shell in the OpenCode check" first. Run `pnpm test docs/agentic-development.test.ts`.

## F-47: Test the retrieval comparison against its questions and sections

### Goal

`docs/retrieval-comparison.md` repeats by hand the questions, sections and totals of `cli/retrieval-questions.ts`. Rename a heading in the knowledge base and the document cites a section that no longer exists, with every test green. Add a test that reads the document.

### Acceptance criteria

- [ ] The questions match. Test "asks the same 10 questions as the script": the document's questions equal `QUESTIONS`, in order.
- [ ] The sections exist. Test "cites only sections that exist": every `path#heading` in backticks is a chunk of a document in the knowledge base.
- [ ] The totals add up. Test "adds up its token totals": each total in the results equals the sum of its column.

### Constraints

- Test only. If a check fails on today's document, leave the document alone and report it in the pull request: its marks and numbers are measurements.
- Never run `pnpm compare:retrieval`: it costs money.
- Change only the files under Changes. Add no package.

### Related code and docs

- Changes: `docs/retrieval-comparison.test.ts`
- Reads: `docs/retrieval-comparison.md`
- Reads: `cli/retrieval-questions.ts`
- Reads: `cli/retrieval-questions.test.ts`
- Reads: `src/lib/knowledge.ts`

### Test

Create `docs/retrieval-comparison.test.ts` and write "asks the same 10 questions as the script" first. To see it fail, change one word of a question in the document, then put it back. Run `pnpm test docs/retrieval-comparison.test.ts`.

## F-48: Add an index of the docs, and test their links and commands

### Goal

`docs/` has no index, so on GitHub a reader sees only file names, and nothing notices a link or a command that stops working. Add `docs/README.md`, with one line per document, and a test over the folder.

### Acceptance criteria

- [ ] Links work. Test "has no broken relative link or anchor": every relative link in `docs/**/*.md` leads to a file that exists, and every `#anchor` to a heading.
- [ ] Commands exist. Test "names only pnpm scripts that exist": each `pnpm <name>` in a code span or a fenced block of those files is a script in `package.json` or one of pnpm's own commands, such as `install`, `dlx`, `exec` and `add`.
- [ ] The index is complete today. Test "lists the documents in the index": `docs/README.md` links to `agentic-development.md`, `architecture.md`, `backlog.md`, `design/brief-a.md` and `retrieval-comparison.md`.

### Constraints

- Don't require every file in `docs/` to be in the index: other tasks are adding documents.
- Don't check prose, where `backlog.md` says "the pnpm workspace package", and skip `--filter <package>`.
- Leave out `docs/fleet-tasks.md` from the checks: it quotes commands and files that don't exist yet. Check no external address, and change no other document.
- Change only the files under Changes. Add no package.

### Related code and docs

- Changes: `docs/README.md`
- Changes: `docs/links.test.ts`
- Reads: `package.json`
- Reads: `docs/architecture.md`
- Reads: `docs/backlog.md`

### Test

Create `docs/links.test.ts` and write "lists the documents in the index" first. Run `pnpm test docs/links.test.ts`.

## F-49: Write a setup guide for a new developer

### Goal

`README.md` has no steps for a first run, and what WorkBot needs is spread over `.nvmrc`, `package.json`, `.env.example` and `AGENTS.md`. Write `docs/getting-started.md`: what to install, how to start the app and check it, what works with no key, and what needs a key, Chrome or ffmpeg.

### Acceptance criteria

- [ ] The versions are right. Test "names the pinned Node and pnpm versions": the guide has the version in `.nvmrc` and the pnpm version in `packageManager`.
- [ ] The commands exist. Test "uses only commands that exist": each `pnpm <name>` in a code span or a fenced block of the guide is a script in `package.json` or a command of pnpm's own, skipping `--filter <package>`.
- [ ] The variables exist. Test "names only variables that are documented": every name in backticks written in capitals with an underscore is in `.env.example` or `site/.env.example`, or is `GITHUB_MCP_PAT`, which `.mcp.json` reads.

### Constraints

- Check each claim in the code, such as what search does without `pnpm knowledge:index`. Mark the commands that cost money.
- `README.md` can't change, so say in the pull request that it should link here. Never read `.env.local`.
- Change only the files under Changes. Add no package.

### Related code and docs

- Changes: `docs/getting-started.md`
- Changes: `docs/getting-started.test.ts`
- Reads: `README.md`
- Reads: `AGENTS.md`
- Reads: `.env.example`
- Reads: `site/.env.example`
- Reads: `.mcp.json`
- Reads: `package.json`
- Reads: `src/lib/config.ts`
- Reads: `src/lib/db.ts`
- Reads: `src/lib/knowledge.ts`

### Test

Create `docs/getting-started.test.ts` and write "names the pinned Node and pnpm versions" first. Run `pnpm test docs/getting-started.test.ts`.

## F-50: Write a guide to the two MCP servers

### Goal

What the servers in `mcp/` offer and need is only in code comments. When a CLI says "Connection closed", nothing tells the reader that the database server needs a real Postgres address, not the embedded database, or that the PostHog server needs two variables. Write `docs/mcp-servers.md`: each server's tools, variables, limits and usual failures.

### Acceptance criteria

- [ ] The tools are all there. Test "lists every tool each server offers": every tool that `listTools` gives, for both servers in process, is in the guide.
- [ ] The variables are all there. Test "names every variable the entry points read": every `process.env.NAME` in `mcp/*.ts` is in the guide.
- [ ] The limits are current. Test "states the current limits": the guide has the values of `MAX_ROWS` and `EVENT_LIMIT`.

### Constraints

- Say that the database server refuses writes, not how. Don't quote error messages or say how long values are shown: other tasks are changing these. Include no real key, address or project id.
- Change only the files under Changes. Add no package.

### Related code and docs

- Changes: `docs/mcp-servers.md`
- Changes: `docs/mcp-servers.test.ts`
- Reads: `mcp/database.ts`
- Reads: `mcp/posthog.ts`
- Reads: `src/mcp/database.ts`
- Reads: `src/mcp/posthog.ts`
- Reads: `src/mcp/database.test.ts`
- Reads: `.mcp.json`
- Reads: `.env.example`

### Test

Create `docs/mcp-servers.test.ts` and write "lists every tool each server offers" first, with the SDK's in-memory transport as in `src/mcp/database.test.ts`. Run `pnpm test docs/mcp-servers.test.ts`.
