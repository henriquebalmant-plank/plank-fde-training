# plank-fde-training

Your project for Plank's [AI FDE Course](https://joinplank.com/ai-fde-course).

One repository for the whole course. Day 1 scaffolds it, and every day after
adds to it: WorkBot, an enterprise workflow platform, grows here week by week.
There are no per-day folders. The project is the deliverable.

## How verification works

When you finish a day, open the day's page in the course and press
**Verify Day N**. Plank reads this public repository (it never writes to it)
and checks whether the commits since your last verified day are broadly that
day's work. What the day ships is the yardstick, and partial progress counts.
Days verify in order.

Keep commits small and messages honest. They are what the check reads.

## Structure

Yours to decide. WorkBot is one app plus a public site in `site/`.
Customers, rules and entities are configuration in `content/`:
[Config-first design](docs/config.md) shows how to add one of each, and when
the repository would split into apps and packages.

## Deploy

Vercel hosts the app and builds it on every push. `main` is production, and every other branch gets a preview, which is staging.

Each environment has its own project or variables, its own keys and its own database, so work on one can't change another.

| Variable                                   | Development (`.env.local`)                                               | Staging (Vercel Preview)                     | Production (Vercel Production)     |
| ------------------------------------------ | ------------------------------------------------------------------------ | -------------------------------------------- | ---------------------------------- |
| `DATABASE_URL`                             | Your own Postgres, or unset for the embedded database                    | A database of its own, such as a Neon branch | The production database            |
| `ANTHROPIC_API_KEY`                        | Your key                                                                 | A key of its own                             | A key of its own                   |
| `INNGEST_EVENT_KEY`, `INNGEST_SIGNING_KEY` | Unset: `pnpm inngest` runs the workflows                                 | From Inngest's Vercel integration            | From Inngest's Vercel integration  |
| `GITHUB_TOKEN`, `GITHUB_REPO`              | Optional: a token for one repository, with Issues read and write         | Unset                                        | Unset until `/admin` has a sign-in |
| `GITHUB_WEBHOOK_SECRET`                    | Optional: the secret of the repository's webhook for issues              | Unset                                        | Unset until `/admin` has a sign-in |
| `CUSTOMER`                                 | Optional: a file in `content/customers/`, `fieldstone-supply` by default | Optional; fixed at build time                | Optional; fixed at build time      |
| `ALERT_DAILY_DOLLARS`                      | Optional, 5 by default                                                   | Optional                                     | Optional                           |

`.env.example` lists every variable and says what each one is for. Keys stay on the server: never put one in a `NEXT_PUBLIC_` variable.

- **Database:** Postgres with the pgvector extension, such as Neon. The app creates its tables when it first connects.
- **Workflows:** Inngest Cloud runs the functions in `src/inngest/`. Its Vercel integration sets the two Inngest keys and syncs the functions on each deploy. When Vercel's Deployment Protection blocks that sync, register them by hand: `curl -X PUT https://<production domain>/api/inngest`.
- **Knowledge base:** run `pnpm knowledge:index` with that environment's `DATABASE_URL` after editing `content/knowledge/`.

- **Tickets:** with `GITHUB_TOKEN` and `GITHUB_REPO` set, WorkBot copies that repository's issues every 15 minutes to `/admin/tickets`, and `pnpm chat` can find, file and comment on them. With `GITHUB_WEBHOOK_SECRET` too, and a webhook on the repository for Issues events, a change arrives in seconds. [The data layer](docs/data-layer.md) says how the copy stays fresh and clean. [Integrations](docs/integrations.md) says how, and compares the 3 routes to a customer's system.

To release:

1. Run `/pre-deploy` in Claude Code. It checks types, tests, stray logs and required variables.
2. Run `pnpm check`, which builds what the deploy builds.
3. Merge to `main`, or run `vercel --prod` from the linked project.
4. Open `/api/health` and check that `commit` is the one you released.

After a release, `/admin/traces` shows each model call with its cost and time. An hourly check writes to the outbox on `/admin/inbox` when over 10% of the last hour's calls failed, or when a day's spend passes `ALERT_DAILY_DOLLARS`.

## Your profile

Every verified day appears on your public profile at
`joinplank.com/fde/<your-github-login>`, with what you shipped and the skills
it added. The repository description links to it; add the same link as the
repository's website so it shows under the name.
