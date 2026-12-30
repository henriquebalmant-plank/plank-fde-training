# The data layer

How records from different systems reach one shape in Postgres, stay fresh, get cleaned, and say how old they are.

## The flow

```mermaid
flowchart LR
  GitHub["GitHub issues"]
  Requests["WorkBot requests"]
  Documents["Documents read by WorkBot"]
  Web["Web pages"]
  Pull["sync: every 15 minutes, or Sync now"]
  Hook["POST /api/webhooks/github"]
  Night["reconcile: every night, or Reconcile now"]
  Map["Mapping per source: unified.ts"]
  Rules["Rules: content/rules.rules, then the customer's"]
  Tickets[("tickets")]
  Contacts[("contacts")]
  Log[("sync_log: lag and drift")]
  Cache[("cache: value and time fetched")]
  Page["/admin/tickets"]
  Tools["find_ticket, find_contact"]
  Read["read_url"]

  GitHub --> Pull
  GitHub --> Hook
  GitHub --> Night
  Requests --> Pull
  Documents --> Pull
  Pull --> Map
  Hook --> Map
  Night --> Map
  Map --> Rules
  Rules --> Tickets
  Rules --> Contacts
  Pull --> Log
  Hook --> Log
  Night --> Log
  Tickets --> Page
  Log --> Page
  Tickets --> Tools
  Contacts --> Tools
  Web --> Read
  Read --- Cache
  Cache -->|"reads and ages"| Page
```

## One shape

[unified.ts](../src/lib/unified.ts) has a `Ticket` and a `Contact`, and one mapping per source. A new system needs a new mapping, not a new table.

| Source                    | Becomes | Id                | Notes                                                       |
| ------------------------- | ------- | ----------------- | ----------------------------------------------------------- |
| GitHub issue              | Ticket  | `github#164`      | The pull's record and the webhook's differ. Both map to one |
| WorkBot request           | Ticket  | `workbot#<id>`    | Has its team already, so no rule routes it                  |
| GitHub login              | Contact | From the login    | Only the name                                               |
| Invoice, email and letter | Contact | From the document | The vendor or the sender. A job posting gives none          |

- `raw` keeps the source's own record, so a field that the shape leaves out isn't lost.
- `applied` lists what a rule changed: the rule, the field, the old value and the new one.
- An older version never replaces a newer row, so deliveries can arrive out of order.
- A later sighting of a contact fills only the fields that are missing.
- An id names no repository, so the copy holds one repository.

## Three ways in

| Path                                    | What it brings                                    | What it can miss                                                         |
| --------------------------------------- | ------------------------------------------------- | ------------------------------------------------------------------------ |
| Webhook, `/api/webhooks/github`         | One issue, seconds after it changes               | A delivery that never arrives                                            |
| Pull, every 15 minutes                  | Issues changed since the newest one in the copy   | A deletion, and an older change whose webhook was lost after a newer one |
| Reconciliation, every night at 3:05 UTC | Every issue. It mends rows and drops what is gone | A change or a deletion made while it runs, until the next path or night  |

- **The webhook checks the signature on the raw bytes before it parses them.** No secret or a wrong signature gets 401. Another event or repository gets 204, a body that isn't an issue 400, and one over 1 MB 413.
- **Reconciliation drops a row only after every page has arrived,** and never one that changed after it started.
- **Lag is logged only for a change.** GitHub returns the newest issue again on every pull. The course's reference run logs that one each time, so its pull lag isn't comparable with ours.

## The rule table

[content/rules.rules](../content/rules.rules), then the customer's file, such as [fieldstone-supply.rules](../content/customers/fieldstone-supply.rules), run in order when a record is stored. The files are checked at startup, and they can't name a team that the customer doesn't have. [Config-first design](config.md#add-a-rule) has the language and how to add a rule.

| Rule                     | What it does                                                                       |
| ------------------------ | ---------------------------------------------------------------------------------- |
| `contact-phone`          | Writes a phone of 7 digits or more as E.164. 10 digits are North American          |
| `contact-company`        | Names the company after the email's domain, unless it is a personal mailbox        |
| `ticket-finance`         | Routes by words in the title, when no one has set a team                           |
| `ticket-engineering`     | The same                                                                           |
| `ticket-operations`      | The same                                                                           |
| `ticket-building-faults` | The same, for lights, heating and leaks. A model wrote it and a person approved it |
| `invoice-over-5000`      | Sends an invoice over 5,000 to a person                                            |

## Cache with a stated age

[cache.ts](../src/lib/cache.ts) keeps each page that `read_url` reads, per tenant, for an hour. An older page still answers at once while a new one is fetched. The answer starts with the time, such as "As of 14:02 UTC on 2026-12-30:". A failed fetch is never stored.

## Measurements

All from 2026-12-30, on one machine, with this repository's 58 issues and a database made for the test.

| What                                   | Result                                               | The run                                                             |
| -------------------------------------- | ---------------------------------------------------- | ------------------------------------------------------------------- |
| First pull                             | 58 issues in 3.4 s                                   | Sync now on `/admin/tickets`, in `next dev`                         |
| Next pull                              | 1.3 s                                                | Sync now again                                                      |
| Reconciliation                         | 2.7 s, 0 missed, 0 gone                              | Reconcile now                                                       |
| Reconciliation after damage            | 1 missed, 1 gone                                     | The live test makes one row old and adds a row with no issue        |
| Lag by webhook                         | 2 s                                                  | One change to #305, then a signed copy of the issue sent to the app |
| Lag by pull                            | 573 s, about 9.5 minutes                             | One change to #305, picked up by the 15-minute schedule             |
| Teams set by the rules                 | 4 of 58 tickets                                      | The first pull                                                      |
| Page read, not in the cache            | 265 ms                                               | A throwaway script calls `read_url` on one public page              |
| The same page from the cache           | 1.3 ms and 1.0 ms                                    | The same script                                                     |
| A page older than an hour              | 1.1 ms, with its old time. The next read had the new | The same script, after it made the page 2 hours old                 |
| Contacts from 22 sample documents      | 21, of which 8 got a company from the email's domain | A throwaway script on Haiku                                         |
| A contact by a phone typed another way | Found, with one call to `find_contact`               | A throwaway script on Haiku, with one invented invoice              |

- **The webhook's lag leaves out GitHub's own delivery.** The signed copy went to the app directly. The change was a comment, which the Issues event doesn't report.
- **Each lag is one change,** not a median of many. The longest wait for a pull is 15 minutes plus the pull itself.
- **The Haiku runs used the Claude Code sign-in, not `pnpm chat`,** because the API has no credit. Whether the model repeats the time of a cached page was not tested.
- **None of the 30 sample documents has a phone or a total over 5,000,** so an invented invoice stands in for both.

To repeat the sync's numbers, set `GITHUB_TOKEN` and `GITHUB_REPO` in `.env.local`, then run `pnpm test:live src/app/api/webhooks/github/route.live.test.ts`. It only reads GitHub and calls no model.

## Not built

- **A webhook on the repository.** The route is ready and tested. Turning it on needs a public address and the secret on both sides.
- **The sync in production:** the token is not set there, because `/admin` has no sign-in (WB-21). `sync` still runs there for requests and contacts.
- **A second ticketing system or a second repository.**
- **Merging one person seen in two systems.** A GitHub login and a sender stay two contacts.

## Limits

- **Few tickets here get a team.** The rules match a customer's words, such as "invoice" or "printer", and most issues here are about building WorkBot.
- **A letter's sender can be messy:** name, title and company in one field, when the letter gives no email.
- **A local phone number gets a wrong "+".** "555-0142" becomes "+5550142". The course sets the rule at 7 digits. A number that starts with 0 stays as typed, because nobody can tell its country.
- **The 5,000 rule reads the number, whatever the currency.**
- **A company from a domain is a guess, and it stays** when a later document gives the real name.
- **A stale page has no oldest age.** One read after a month answers with that month-old text, and says so.
- **Visitors without a cookie share one tenant,** and so the same cached pages.
- **Nothing deletes old rows** in `cache`, `cache_reads` or `sync_log`.
- **`sync` wakes the database every 15 minutes,** with or without a ticketing system.
