// The copy of the tickets, whose one shape is in unified.ts, and the writes to
// the ticketing system that must happen only once. The terminal chat loads this
// outside Next.js, so it imports neither `server-only` nor `@/lib/config`, and
// functions that need the database take it as a parameter.
import { z } from "zod";

import { repoArgs } from "./github";
import type { Mcp } from "./mcp";
import { logDrift, logLag } from "./sync-log";
import type { Query } from "./tools";
import { fromIssue, IssueSchema, upsertTickets, type Ticket } from "./unified";

/** The most issues GitHub returns in a page. */
const PAGE_SIZE = 100;

const PageSchema = z.object({
  issues: z.array(IssueSchema),
  pageInfo: z.object({
    hasNextPage: z.boolean(),
    endCursor: z.string().nullish(),
  }),
});

/**
 * The repository's issues, open and closed, a page at a time. With `since`,
 * only those that changed at or after that time, and with `state`, only those
 * in it. The oldest change comes first, so a pull that stops halfway can go on
 * from the newest one it stored.
 */
export async function* issuePages(
  mcp: Pick<Mcp, "call">,
  {
    repo,
    since,
    state,
  }: { repo: string; since?: string; state?: "OPEN" | "CLOSED" },
): AsyncGenerator<Ticket[]> {
  let after: string | undefined;
  do {
    const text = await mcp.call("list_issues", {
      ...repoArgs(repo),
      orderBy: "UPDATED_AT",
      direction: "ASC",
      perPage: PAGE_SIZE,
      ...(since && { since }),
      ...(state && { state }),
      ...(after && { after }),
    });
    const { issues, pageInfo } = PageSchema.parse(JSON.parse(text));
    yield issues.map((issue) => fromIssue(repo, issue));
    after = pageInfo.hasNextPage
      ? (pageInfo.endCursor ?? undefined)
      : undefined;
  } while (after);
}

const COLUMNS = `id, source, key, title, body, state, assignee, team, labels,
  link, updated_at as "updatedAt", applied`;

/** A row of `tickets`. Both database drivers return jsonb already parsed. */
const RowSchema = z.object({
  id: z.string(),
  source: z.enum(["github", "workbot"]),
  key: z.string(),
  title: z.string(),
  body: z.string(),
  state: z.enum(["open", "closed"]),
  assignee: z.string().nullable(),
  team: z.string().nullable(),
  labels: z.array(z.string()),
  link: z.string(),
  updatedAt: z.date().transform((date) => date.toISOString()),
  applied: z.array(
    z.object({
      rule: z.string(),
      field: z.string(),
      from: z.unknown(),
      to: z.unknown(),
    }),
  ),
});

/** A ticket read from the copy, without the source's own record. */
export type StoredTicket = Omit<Ticket, "raw">;

/** What a pull did. `missed` and `gone` stay 0 unless the pull is full. */
export type Pulled = {
  /** How many issues the system listed. */
  count: number;
  /** Issues whose change the copy lacked. */
  missed: number;
  /** Rows dropped because the system no longer lists them. */
  gone: number;
};

/** The clocks of the database and of GitHub can differ by this much. */
const CLOCK_SKEW_MS = 60 * 60 * 1000;

/**
 * Copies the repository's issues into `tickets`, and logs each change's lag.
 *
 * After the first pull it asks only for what changed since the newest ticket it
 * has. So it can't see a change older than that which never arrived, such as a
 * webhook that got lost, or a deletion. With `full` it reconciles: it reads
 * every issue, and logs and mends what the copy missed and what is gone.
 *
 * The first pull logs no lag and nothing missed: its lags would be the ages of
 * old issues.
 */
export async function pullTickets(
  db: Query,
  mcp: Pick<Mcp, "call">,
  repo: string,
  { full = false }: { full?: boolean } = {},
): Promise<Pulled> {
  // Not "no tickets yet": a webhook can store one before the first pull, and a
  // first pull that stopped halfway has stored some.
  const first = (await lastSync(db, "github")) === undefined;
  const pulled =
    full || first
      ? await pullAll(db, mcp, repo, first)
      : await pullChanges(db, mcp, repo);
  await db(
    `insert into syncs (source, count) values ('github', $1)
     on conflict (tenant, source) do update
     set pulled_at = now(), count = excluded.count`,
    [pulled.count],
  );
  return pulled;
}

/** What changed since the newest ticket in the copy. */
async function pullChanges(
  db: Query,
  mcp: Pick<Mcp, "call">,
  repo: string,
): Promise<Pulled> {
  const [{ newest }] = await db<{ newest: Date | null }>(
    "select max(updated_at) as newest from tickets where source = 'github'",
  );
  let count = 0;
  for await (const page of issuePages(mcp, {
    repo,
    since: newest?.toISOString(),
  })) {
    // `since` includes its own time, so the newest ticket comes again with each
    // pull. The course's reference run logs its lag each time. Here only a
    // change counts: in a quiet week the median would grow to days.
    await logLag(db, "pull", (await store(db, page)).changed);
    count += page.length;
  }
  return { count, missed: 0, gone: 0 };
}

/** Every issue. Rows of issues that are no longer listed go. */
async function pullAll(
  db: Query,
  mcp: Pick<Mcp, "call">,
  repo: string,
  first: boolean,
): Promise<Pulled> {
  const [{ start }] = await db<{ start: Date }>("select now() as start");
  const listed = new Set<string>();
  let missed = 0;
  const take = async (page: Ticket[]) => {
    for (const { id } of page) listed.add(id);
    const { changed } = await store(db, page);
    if (first) return;
    await logDrift(
      db,
      "missed",
      changed.map(({ id }) => id),
    );
    missed += changed.length;
  };

  // Both by name: a list that left the closed ones out would drop their rows.
  for (const state of ["OPEN", "CLOSED"] as const) {
    for await (const page of issuePages(mcp, { repo, state })) await take(page);
  }

  // From here every page has arrived. A row that is newer than the start can
  // be an issue made since, which no page had.
  const rows = await db<{ id: string }>(
    "select id from tickets where source = 'github' and updated_at < $1",
    [start],
  );
  let unlisted = rows.map(({ id }) => id).filter((id) => !listed.has(id));
  if (unlisted.length > 0) {
    // An issue reopened between the two lists is in neither, but has changed.
    const since = new Date(start.getTime() - CLOCK_SKEW_MS).toISOString();
    for await (const page of issuePages(mcp, { repo, since })) await take(page);
    unlisted = unlisted.filter((id) => !listed.has(id));
  }
  const dropped = await db<{ id: string }>(
    `delete from tickets
     where id in (select jsonb_array_elements_text($1::jsonb))
       and updated_at < $2
     returning id`,
    [unlisted, start],
  );
  await logDrift(
    db,
    "gone",
    dropped.map(({ id }) => id),
  );
  return { count: listed.size, missed, gone: dropped.length };
}

/**
 * Stores the tickets. `stored` has the ids whose row now holds this version,
 * and `changed` the tickets that were new, or newer than their row.
 */
async function store(
  db: Query,
  tickets: Ticket[],
): Promise<{ stored: Set<string>; changed: Ticket[] }> {
  const rows = await db<{ id: string; updatedAt: Date }>(
    `select id, updated_at as "updatedAt" from tickets
     where id in (select jsonb_array_elements_text($1::jsonb))`,
    [tickets.map(({ id }) => id)],
  );
  const before = new Map(rows.map((row) => [row.id, row.updatedAt.getTime()]));
  const stored = new Set(await upsertTickets(db, tickets));
  const changed = tickets.filter(
    ({ id, updatedAt }) =>
      stored.has(id) && Date.parse(updatedAt) > (before.get(id) ?? -Infinity),
  );
  return { stored, changed };
}

/**
 * Stores a ticket that the system pushed, and logs its lag. False when the row
 * is newer, because deliveries can come out of order. A version that comes
 * twice changes nothing and logs no lag.
 */
export async function receiveTicket(
  db: Query,
  ticket: Ticket,
): Promise<boolean> {
  const { stored, changed } = await store(db, [ticket]);
  await logLag(db, "webhook", changed);
  return stored.has(ticket.id);
}

/** Drops the row of a ticket that was deleted in its system. */
export async function dropTicket(db: Query, id: string): Promise<void> {
  await db("delete from tickets where id = $1", [id]);
}

/** The copy, the newest change first. With `source`, only that one's tickets. */
export async function listTickets(
  db: Query,
  source?: Ticket["source"],
): Promise<StoredTicket[]> {
  const rows = await db(
    `select ${COLUMNS} from tickets
     where $1::text is null or source = $1
     order by updated_at desc, id desc`,
    [source ?? null],
  );
  return z.array(RowSchema).parse(rows);
}

/** When the source was last pulled, and how many tickets that pull got. */
export async function lastSync(
  db: Query,
  source: string,
): Promise<{ pulledAt: Date; count: number } | undefined> {
  const [row] = await db<{ pulledAt: Date; count: number }>(
    `select pulled_at as "pulledAt", count from syncs where source = $1`,
    [source],
  );
  return row;
}

/** The most tickets a search returns. */
const MAX_FOUND = 10;

/**
 * Searches the copy for the words, in the titles and bodies of every source's
 * tickets. A ticket needs only one of them, because a duplicate is rarely
 * worded the same. Those with the most words come first, then the open ones,
 * then the newest change.
 */
export async function findTickets(
  db: Query,
  words: string,
): Promise<StoredTicket[]> {
  const patterns = [...new Set(words.toLowerCase().split(/\s+/))]
    .map((word) => word.replace(/^[("'#]+|[)"'.,;:!?]+$/g, ""))
    .filter(Boolean)
    // %, _ and \ mean themselves here, not a wildcard.
    .map((word) => `%${word.replace(/[\\%_]/g, "\\$&")}%`);
  if (patterns.length === 0) return [];
  const score = patterns
    .map((_, i) => {
      const param = `$${i + 1}`;
      return `(case when title ilike ${param} or body ilike ${param} then 1 else 0 end)`;
    })
    .join(" + ");
  const rows = await db(
    `select ${COLUMNS}
     from (select *, ${score} as score from tickets) as scored
     where score > 0
     order by score desc, state = 'open' desc, updated_at desc
     limit ${MAX_FOUND}`,
    patterns,
  );
  return z.array(RowSchema).parse(rows);
}

/** What a write made: the ticket's number, and the link to it or its comment. */
export type Filing = { number: number; link: string };

export type Outcome =
  /** This call made it. */
  | ({ status: "made" } & Filing)
  /** An earlier call with the key made it. */
  | ({ status: "repeat" } & Filing)
  /** Another call has the key, and its result isn't known yet. */
  | { status: "in flight" };

/** After this long without a result, the call that claimed a key has crashed. */
export const STALE_MINUTES = 5;

/**
 * Makes a write once per kind and key, however often it is called. The key is
 * claimed before the write, so of two calls at the same time only one writes.
 *
 * `find` looks in the ticketing system for what was made under the key since
 * the first claim. It runs when the record can't be trusted: the claim is
 * stale, or the write threw, which it can also do after it was made.
 */
export async function once(
  db: Query,
  kind: string,
  key: string,
  write: () => Promise<Filing>,
  find: (since: Date) => Promise<Filing | undefined>,
): Promise<Outcome> {
  const record = async ({ number, link }: Filing) => {
    await db(
      "update filings set number = $3, link = $4 where kind = $1 and key = $2",
      [kind, key, number, link],
    );
  };

  // As text, claimed_at keeps the microseconds that a Date would lose.
  type Claim = { key: string; created_at: Date; claimed: string };
  let [claim] = await db<Claim>(
    `insert into filings (kind, key) values ($1, $2)
     on conflict do nothing
     returning key, created_at, claimed_at::text as claimed`,
    [kind, key],
  );

  if (!claim) {
    const [row] = await db<{
      number: number | null;
      link: string | null;
      created_at: Date;
      stale: boolean;
    }>(
      `select number, link, created_at,
         claimed_at < now() - interval '${STALE_MINUTES} minutes' as stale
       from filings where kind = $1 and key = $2`,
      [kind, key],
    );
    if (row?.link && row.number !== null) {
      return { status: "repeat", number: row.number, link: row.link };
    }
    // No row: the other call failed just now, and gave the key back.
    if (!row?.stale) return { status: "in flight" };

    const found = await find(row.created_at);
    if (found) {
      await record(found);
      return { status: "repeat", ...found };
    }
    // Two calls can get here together. The guard lets one of them through.
    [claim] = await db<Claim>(
      `update filings set claimed_at = now()
       where kind = $1 and key = $2 and link is null
         and claimed_at < now() - interval '${STALE_MINUTES} minutes'
       returning key, created_at, claimed_at::text as claimed`,
      [kind, key],
    );
    if (!claim) return { status: "in flight" };
  }

  let made: Filing;
  try {
    made = await write();
  } catch (error) {
    let found: Filing | undefined;
    try {
      found = await find(claim.created_at);
    } catch {
      // Nobody knows whether it was made, so the claim stays. Once it is
      // stale, the next call looks again.
      const reason = error instanceof Error ? error.message : String(error);
      throw new Error(
        `${reason}. It may have been made all the same: try again with the same key in ${STALE_MINUTES} minutes`,
        { cause: error },
      );
    }
    if (!found) {
      // Give the key back, unless another call has taken the claim over.
      await db(
        `delete from filings where kind = $1 and key = $2 and link is null
           and claimed_at = $3::text::timestamptz`,
        [kind, key, claim.claimed],
      );
      throw error;
    }
    made = found;
  }
  // Outside the try: if this fails, the write is made and the claim must stay.
  await record(made);
  return { status: "made", ...made };
}
