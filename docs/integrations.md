# Integrations

How WorkBot reaches the systems a customer already runs. There are 3 routes: an integration platform with a catalog of tools (Composio), a platform that also syncs data (Nango), and the vendor's own MCP server.

## The route of each system

| System                              | Route                  | What it needs                                                                        | Result             |
| ----------------------------------- | ---------------------- | ------------------------------------------------------------------------------------ | ------------------ |
| Ticketing: GitHub issues            | GitHub's MCP server    | A fine-grained token for one repository, with Issues read and write. No OAuth app    | Measured           |
| Ticketing: Linear or Zendesk        | Nango, with its sync   | A Nango account, and a connection to the ticketing system                            | From documentation |
| Customer relationship management    | Composio               | A Composio account, a sandbox of the system, and a connected account for each person | From documentation |
| Calendar, for appointment reminders | A calendar integration | A calendar account and each person's authorization                                   | Not built          |

Only the first route can run here: the others need accounts that this project doesn't open. Of what a platform adds beyond authorization, WorkBot needs the sync, and builds it itself.

## The flow

```mermaid
flowchart LR
  GitHub["GitHub issues"]
  MCP["GitHub's MCP server"]
  Sync["Sync: every 15 minutes, or Sync now"]
  Copy[("tickets, the copy in Postgres")]
  Filings[("filings, one row per key")]
  Page["/admin/tickets"]
  Find["find_ticket"]
  Write["file_ticket, comment_on_ticket"]
  Chat["Terminal chat"]

  GitHub --- MCP
  MCP -->|"reads issues"| Sync
  Sync --> Copy
  Copy --> Page
  Copy --> Find
  Find --> Chat
  Chat --> Write
  Write -->|"claims the key"| Filings
  Write ==>|"WRITES, once per key"| MCP
```

The thick arrow is the only one that changes anything in GitHub.

## The tools

GitHub's server offers 11 tools for issues. The model sees 3, in [github.ts](../src/lib/github.ts), and only in the terminal chat. The web chat is open to anyone and gets none.

| Tool                | What it does                                         | Changes GitHub      |
| ------------------- | ---------------------------------------------------- | ------------------- |
| `find_ticket`       | Searches the copy by words in the title and the body | No                  |
| `file_ticket`       | Files a ticket under a key                           | One issue per key   |
| `comment_on_ticket` | Adds a comment under a key                           | One comment per key |

- **A key makes a write safe to repeat.** The model repeats calls, and an answer can get lost. The first call claims the key in `filings`. A repeated call gets the first result. After 5 minutes without a result, or after a failed write, WorkBot looks in GitHub for the key before it writes again.
- **The last line of each write names the key,** such as `Filed by WorkBot (REQ-88).`, so anyone can find it in GitHub.
- **`dry_run` describes the write and makes none.**
- **No tool closes, reassigns or deletes a ticket.**
- **Ticket text is marked as data.** The repository is public, so anyone can write an issue that tries to instruct the model.

**A trial with a model, 2026-12-30.** Haiku got the chat's system prompt and these tools through the Claude Code sign-in. It was not `pnpm chat`, because the API has no credit. Asked for a ticket about a light under the key `REQ-88`, it called `find_ticket`, found no ticket for that light, called `file_ticket` once and gave the number and the link of [#305](https://github.com/henriquebalmant-plank/plank-fde-training/issues/305). Asked to file it again, it got the same issue back. It did not look in the knowledge base first.

## The 3 routes compared

Measured on 2026-12-30 on one machine, or read that day in each product's documentation. A cell marked "Unknown" has no answer in the pages read.

| Question                 | GitHub's MCP server                                                                                                                                                                                                                                                                                                                  | Composio                                                                                                                                                                | Nango                                                                                                                                                                                                                 |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Time to a first call     | **Measured:** 3.6 s from connecting to a page of 55 issues: connect 0.8 s, tool list 0.4 s, page 2.4 s. The only setup is a token                                                                                                                                                                                                    | **Documentation:** an account, an API key and [one package](https://docs.composio.dev/docs/quickstart). Time: unknown                                                   | **Documentation:** an account, a key and [the CLI](https://nango.dev/docs/getting-started/quickstart) for your own functions, which are off by default on free accounts. Time: unknown                                |
| Authorization per person | **Measured:** none here. One token, and every write carries its owner's name. **Documentation:** OAuth is possible with [a GitHub App or OAuth App](https://github.com/github/github-mcp-server)                                                                                                                                     | **Documentation:** [a connected account for each user](https://docs.composio.dev/docs/authentication), through a hosted link. Composio stores the tokens                | **Documentation:** [a connection for each account](https://nango.dev/docs/guides/auth/overview), through its Connect screen. Nango stores the tokens                                                                  |
| Control of the schema    | **Measured:** full for the 3 tools the model sees. GitHub decides its own 11, and what they answer: a list of issues has no links, and a write returns only an id and a link                                                                                                                                                         | **Documentation:** your own tools are yours. For the catalog's, [a version can be pinned](https://docs.composio.dev/docs/tools-direct/toolkit-versioning)               | **Documentation:** your own models and tools. [A catalog tool you change](https://nango.dev/docs/guides/tools/customize-tools) stops getting updates                                                                  |
| When a token expires     | **Measured with a refused token:** the connection fails with `unauthorized: token authentication failed`, before any tool runs. **Documentation:** an expired token [can't be restored](https://docs.github.com/en/authentication/keeping-your-account-and-data-secure/token-expiration-and-revocation), so a person makes a new one | **Documentation:** refreshed automatically. If that fails, the connection turns `EXPIRED`, a webhook says so and the user reconnects. What a tool call returns: unknown | **Documentation:** [refreshed automatically](https://nango.dev/docs/guides/auth/token-refreshing), at least once a day. If that fails, a webhook says so, then the API answers 424. What a running sync does: unknown |
| Coverage                 | **Measured:** GitHub only, 11 tools for issues                                                                                                                                                                                                                                                                                       | **Documentation:** its own pages say 1,500+, 2,000+ and [2,623](https://docs.composio.dev/toolkits)                                                                     | **Documentation:** [1,800+ APIs](https://nango.dev/docs/getting-started/intro-to-nango)                                                                                                                               |
| A synced copy            | **Measured:** ours. First pull 3.2 s for 55 issues; the next 1.9 s for 1                                                                                                                                                                                                                                                             | **Unknown:** its pages describe calls and [triggers](https://docs.composio.dev/docs/triggers), not a sync                                                               | **Documentation:** included, as often as [every 30 seconds](https://nango.dev/docs/guides/platform/limits). Records stay in Nango's cache, and the app reads them from there                                          |
| Safe repeat of a write   | **Measured:** ours, by key                                                                                                                                                                                                                                                                                                           | **Unknown**                                                                                                                                                             | **Unknown.** Its documentation warns that a retry after a timeout can repeat a write                                                                                                                                  |
| Cost                     | **Measured:** no charge in these runs. Price and rate limit of the server: unknown                                                                                                                                                                                                                                                   | **Documentation:** [10,000 calls a month free](https://composio.dev/pricing). The next plan, $18 a seat, is marked "Coming soon"                                        | **Documentation:** free up to [10 connections and 10,000 calls](https://nango.dev/pricing) a month, then from $50 a month                                                                                             |
| Hosting it yourself      | **Documentation:** the server is [open source](https://github.com/github/github-mcp-server)                                                                                                                                                                                                                                          | **Documentation:** [Enterprise only](https://docs.composio.dev/docs/deployment)                                                                                         | **Documentation:** the free version has [authorization and proxy only](https://nango.dev/docs/guides/platform/self-hosting/self-hosting), no syncs or tools                                                           |

To repeat the measured column, set `GITHUB_TOKEN` and `GITHUB_REPO` in `.env.local`, then:

- **Connection, tool list, a page and a refused token:** `node --env-file=.env.local scripts/probe-github.mjs`.
- **The sync:** `pnpm dev`, then Sync now on `/admin/tickets`, twice.
- **The writes:** `pnpm test:live src/lib/github.live.test.ts`. It files one issue, repeats it, comments and closes it. It calls no model.

The code, without the page, tests, comments and blank lines: the MCP client is 66 lines, the connection and the 3 tools 302, the copy and the keys 267, and the scheduled sync 25.

## The choice

1. **The vendor's MCP server where one exists.** The vendor keeps the tools working, and we keep the 3 the model sees.
2. **A platform for the long tail:** systems that a customer needs once, or that need each person's own authorization.
3. **A platform again when data must be synced and the team would rather not own the sync.** Nango documents one.

The record is D18 in [decisions.md](../brain/architecture/decisions.md).

## Out of scope

- **A CRM through Composio, and ticketing through Nango:** each needs an account that this project doesn't open.
- **Appointment reminders through a calendar:** they need a calendar account. The daily reminders keep their own schedule.
- **A person's own authorization:** every write carries the name of the token's owner, not of the person who asked.
- **Production:** the token is not set on Vercel, because `/admin` has no sign-in (WB-21). The page there says "Not configured".

## Known gaps

- An issue deleted in GitHub stays in the copy until the nightly reconciliation, unless the webhook is set up.
- An expired token makes the copy old. The page shows its age, but nothing raises an alert.
- If GitHub doesn't list a new issue for some seconds and its answer was lost too, the same key could file it twice.
- Keys belong to a kind of write, not to a repository. After `GITHUB_REPO` changes, an old key still gives the old repository's ticket.
- The tool descriptions have no eval score, because the API has no credit.
