# WorkBot

WorkBot answers employees' questions from the company's documents, turns messages and files into work requests, and researches those requests. It is built for [Fieldstone Supply](../customers/fieldstone-supply.md).

## Parts and who uses them

| Part                                      | Who uses it                     | What it does                                                                                 |
| ----------------------------------------- | ------------------------------- | -------------------------------------------------------------------------------------------- |
| Requests, `/requests`                     | Every employee                  | File a request, find it by team and status, and move it from open to done                    |
| Chat, `/chat`                             | Every employee                  | Answers from the customer FAQ and the policies, and names the document                       |
| Voice, `/voice`                           | Employees who'd rather talk     | Files a request from a spoken call                                                           |
| Policies, `/policies`                     | Every employee                  | Shows the 9 policies that the answers cite                                                   |
| Dashboards, `/dashboards`                 | Team leads                      | Draws a dashboard of the requests from a question                                            |
| Investigate, on a request                 | Operations and support          | Researches the request in the knowledge base and on the web, and saves a report with sources |
| Document inbox, `/admin/inbox`            | Reviewers                       | Reads invoices, emails, letters and job postings, and asks a person when unsure              |
| Traces and prompts, `/admin`              | WorkBot's own team              | Shows what each model call cost, and which prompt version gets the traffic                   |
| Policy explainer, `pnpm explain`          | Support agents, in the terminal | Drafts a reply to a customer, checked by an editor agent                                     |
| Tickets, `/admin/tickets` and `pnpm chat` | Support and operations          | Shows a copy of the GitHub issues; the terminal chat finds them, files new ones and comments |
| Public site, `site/`                      | Visitors                        | One landing page that links to the app                                                       |

## What WorkBot does not do

- **It closes no ticket.** It can file and comment, never close, reassign or delete.
- **It approves nothing.** It names the team to ask. A person approves refunds, purchases and doubtful documents.
- **It has no sign-in.** Anyone who can reach the app can open `/admin`. WB-21 is the ticket.
- **It sends no email or chat messages.** Notices wait in an outbox on `/admin/inbox`.
- **It keeps no chat transcripts.** The browser holds the conversation; the server keeps up to 50 facts per visitor in view.
- **It has no fallback when the model provider is down.** Changing the provider is a manual step.

Sources: [the system prompt](../../src/lib/system-prompt.ts), [the architecture](../../docs/architecture.md) and [the app's routes](../../src/app).
