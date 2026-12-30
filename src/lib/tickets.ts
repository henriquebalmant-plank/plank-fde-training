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
