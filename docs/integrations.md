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
