// Tickets in one shape, whichever system they come from. The terminal chat
// loads this outside Next.js, so it imports neither `server-only` nor
// `@/lib/config`, and functions that need the database take it as a parameter.
import { z } from "zod";

import { repoArgs } from "./github";
import type { Mcp } from "./mcp";
import type { Query } from "./tools";

export type Ticket = {
  /** "owner/repo#number" */
  id: string;
  /** The system and the place in it, such as "github:owner/repo". */
  source: string;
  number: number;
  title: string;
  body: string;
  state: "open" | "closed";
  assignee: string | null;
  labels: string[];
  link: string;
  /** ISO 8601. */
  updatedAt: string;
};

/** The most issues GitHub returns in a page. */
const PAGE_SIZE = 100;

// Only the fields of GitHub's answer that a ticket keeps. An empty field is
// left out of the answer.
const PageSchema = z.object({
  issues: z.array(
    z.object({
      number: z.number(),
      title: z.string(),
      body: z.string().nullish(),
      state: z.string(),
      assignees: z
        .array(z.union([z.string(), z.object({ login: z.string() })]))
        .nullish(),
      labels: z
        .array(z.union([z.string(), z.object({ name: z.string() })]))
        .nullish(),
      updated_at: z.string(),
    }),
  ),
  pageInfo: z.object({
    hasNextPage: z.boolean(),
    endCursor: z.string().nullish(),
  }),
});

export const githubSource = (repo: string) => `github:${repo}`;

/**
 * The repository's issues, open and closed, a page at a time. With `since`,
 * only those that changed at or after that time. The oldest change comes
 * first, so a pull that stops halfway can go on from the newest one it stored.
 */
export async function* issuePages(
  mcp: Pick<Mcp, "call">,
  { repo, since }: { repo: string; since?: string },
): AsyncGenerator<Ticket[]> {
  let after: string | undefined;
  do {
    const text = await mcp.call("list_issues", {
      ...repoArgs(repo),
      orderBy: "UPDATED_AT",
      direction: "ASC",
      perPage: PAGE_SIZE,
      ...(since && { since }),
      ...(after && { after }),
    });
    const { issues, pageInfo } = PageSchema.parse(JSON.parse(text));
    yield issues.map((issue) => {
      const assignee = issue.assignees?.[0];
      return {
        id: `${repo}#${issue.number}`,
        source: githubSource(repo),
        number: issue.number,
        title: issue.title,
        body: issue.body ?? "",
        state: issue.state.toLowerCase() === "closed" ? "closed" : "open",
        assignee:
          (typeof assignee === "object" ? assignee.login : assignee) ?? null,
        labels: (issue.labels ?? []).map((label) =>
          typeof label === "object" ? label.name : label,
        ),
        // GitHub's answer has no link.
        link: `https://github.com/${repo}/issues/${issue.number}`,
        updatedAt: issue.updated_at,
      };
    });
    after = pageInfo.hasNextPage
      ? (pageInfo.endCursor ?? undefined)
      : undefined;
  } while (after);
}

const COLUMNS = `id, source, number, title, body, state, assignee, labels, link,
  updated_at as "updatedAt"`;

/** A row of `tickets`. Both database drivers return jsonb already parsed. */
const RowSchema = z.object({
  id: z.string(),
  source: z.string(),
  number: z.number(),
  title: z.string(),
  body: z.string(),
  state: z.enum(["open", "closed"]),
  assignee: z.string().nullable(),
  labels: z.array(z.string()),
  link: z.string(),
  updatedAt: z.date().transform((date) => date.toISOString()),
});

/**
 * Copies the repository's issues into `tickets`, and returns how many it got.
 * After the first pull it asks only for what changed since the newest ticket
 * it has. That ticket comes again, because `since` includes its own time. It
 * deletes nothing: an issue deleted in GitHub stays in the copy.
 */
export async function pullTickets(
  db: Query,
  mcp: Pick<Mcp, "call">,
  repo: string,
): Promise<number> {
  const source = githubSource(repo);
  const [{ newest }] = await db<{ newest: Date | null }>(
    "select max(updated_at) as newest from tickets where source = $1",
    [source],
  );
  let count = 0;
  for await (const page of issuePages(mcp, {
    repo,
    since: newest?.toISOString(),
  })) {
    if (page.length > 0) await upsert(db, page);
    count += page.length;
  }
  await db(
    `insert into syncs (source, count) values ($1, $2)
     on conflict (source) do update
     set pulled_at = now(), count = excluded.count`,
    [source, count],
  );
  return count;
}

/** Stores a page in one statement. Two pulls can overlap: the newer row wins. */
async function upsert(db: Query, page: Ticket[]): Promise<void> {
  // The array itself: both drivers serialize a value bound to jsonb, so a JSON
  // string would be encoded twice.
  await db(
    `insert into tickets (id, source, number, title, body, state, assignee,
       labels, link, updated_at)
     select id, source, number, title, body, state, assignee, labels, link,
       "updatedAt"
     from jsonb_to_recordset($1::jsonb) as page (id text, source text,
       number int, title text, body text, state text, assignee text,
       labels jsonb, link text, "updatedAt" timestamptz)
     on conflict (id) do update set
       source = excluded.source, number = excluded.number,
       title = excluded.title, body = excluded.body, state = excluded.state,
       assignee = excluded.assignee, labels = excluded.labels,
       link = excluded.link, updated_at = excluded.updated_at
     where excluded.updated_at >= tickets.updated_at`,
    [page],
  );
}

/** The copy, the newest change first. With `source`, only that one's tickets. */
export async function listTickets(
  db: Query,
  source?: string,
): Promise<Ticket[]> {
  const rows = await db(
    `select ${COLUMNS} from tickets
     where $1::text is null or source = $1
     order by updated_at desc, number desc`,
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
 * Searches the copy for the words, in titles and bodies. A ticket needs only
 * one of them, because a duplicate is rarely worded the same. Those with the
 * most words come first, then the open ones, then the newest change.
 */
export async function findTickets(db: Query, words: string): Promise<Ticket[]> {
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
  const rows = await db<Omit<Ticket, "updatedAt"> & { updated_at: Date }>(
    `select id, source, number, title, body, state, assignee, labels, link, updated_at
     from (select *, ${score} as score from tickets) as scored
     where score > 0
     order by score desc, state = 'open' desc, updated_at desc
     limit ${MAX_FOUND}`,
    patterns,
  );
  return rows.map(({ updated_at, ...ticket }) => ({
    ...ticket,
    updatedAt: updated_at.toISOString(),
  }));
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
