import "server-only";

import { io } from "next/cache";
import { z } from "zod";

import { query } from "@/lib/db";
import {
  PRIORITIES,
  STATUSES,
  type NewRequestInput,
  type Priority,
  type RequestFilter,
  type Status,
  type Team,
  type WorkRequest,
} from "@/lib/request-model";
import {
  NewRequestSchema,
  TEAM_LABELS,
  TEAMS,
  WorkRequestSchema,
} from "@/lib/teams";

export { NewRequestSchema, TEAMS, TEAM_LABELS, WorkRequestSchema };

// Requests live in Postgres (see src/lib/db.ts). Every row read back goes
// through WorkRequestSchema, so the rest of the app gets the same shape it
// had when requests lived in memory.

const COLUMNS = `id, title, details, team, priority, status,
  created_at as "createdAt"`;

/**
 * A database row as a WorkRequest. The timestamp becomes an ISO string in UTC:
 * it is a Date in a column, and text with an offset inside Postgres JSON.
 */
function toRequest(row: Record<string, unknown>): WorkRequest {
  const createdAt = z.coerce.date().parse(row.createdAt);
  return WorkRequestSchema.parse({
    ...row,
    createdAt: createdAt.toISOString(),
  });
}

// The id column is a uuid, and Postgres rejects anything else with an error,
// so an id that isn't a UUID is answered as not found before any query.
const IdSchema = z.uuid();
const isId = (id: string) => IdSchema.safeParse(id).success;

export type CreateRequestResult =
  | { success: true; request: WorkRequest }
  | { success: false; error: z.ZodError<NewRequestInput> };

/** Validates the input and, if it is valid, stores it as a new open request. */
export async function createRequest(
  input: unknown,
): Promise<CreateRequestResult> {
  const parsed = NewRequestSchema.safeParse(input);
  if (!parsed.success) return { success: false, error: parsed.error };

  const { title, details, team, priority } = parsed.data;
  const [row] = await query(
    `insert into requests (title, details, team, priority)
     values ($1, $2, $3, $4)
     returning ${COLUMNS}`,
    [title, details, team, priority],
  );
  return { success: true, request: toRequest(row) };
}

/** Every request matching the filter (all of them by default), newest first. */
export async function listRequests(
  filter: RequestFilter = {},
): Promise<WorkRequest[]> {
  // Mark this as request-time data, so a page that lists requests prerenders
  // its Suspense fallback instead of a list frozen at build time.
  await io();
  const { team, status } = filter;
  const rows = await query(
    `select ${COLUMNS} from requests
     where ($1::text is null or team = $1)
       and ($2::text is null or status = $2)
     order by created_at desc, seq desc`,
    [team ?? null, status ?? null],
  );
  return rows.map(toRequest);
}

/** How many of the newest requests a summary holds. */
const LATEST = 10;

export type RequestSummary = {
  total: number;
  /** Every status is present, at 0 when no request has it. Same below. */
  byStatus: Record<Status, number>;
  byTeam: Record<Team, number>;
  byPriority: Record<Priority, number>;
  /** The 10 newest requests, newest first. */
  latest: WorkRequest[];
};

const SummaryRowSchema = z.object({
  status: z.enum(STATUSES),
  team: z.enum(TEAMS),
  priority: z.enum(PRIORITIES),
  count: z.number().int(),
  latest: z.array(z.record(z.string(), z.unknown())).nullable(),
});

/** Counts of every request, and the newest ones, for a generated page. */
export async function requestSummary(): Promise<RequestSummary> {
  // Request-time data, like listRequests().
  await io();
  // One statement, so the counts and the latest requests always agree. Each
  // row counts one status, team and priority; only the first carries latest.
  const rows = await query(
    `with latest as (
       select ${COLUMNS}, seq from requests
       order by created_at desc, seq desc
       limit ${LATEST}
     )
     select status, team, priority, count(*)::int as count,
       case when row_number() over () = 1 then
         (select json_agg(latest order by "createdAt" desc, seq desc)
          from latest)
       end as latest
     from requests
     group by status, team, priority`,
  );

  const summary: RequestSummary = {
    total: 0,
    byStatus: { open: 0, in_progress: 0, done: 0 },
    byTeam: Object.fromEntries(TEAMS.map((team) => [team, 0])),
    byPriority: { low: 0, medium: 0, high: 0, urgent: 0 },
    latest: [],
  };
  for (const row of rows) {
    const { status, team, priority, count, latest } =
      SummaryRowSchema.parse(row);
    summary.total += count;
    summary.byStatus[status] += count;
    summary.byTeam[team] += count;
    summary.byPriority[priority] += count;
    if (latest) summary.latest = latest.map(toRequest);
  }
  return summary;
}

/** Requests still open, made more than this many days ago, oldest first. */
export async function openSince(days: number): Promise<WorkRequest[]> {
  const rows = await query(
    `select ${COLUMNS} from requests
     where status = 'open' and created_at < now() - $1 * interval '1 day'
     order by created_at, seq`,
    [days],
  );
  return rows.map(toRequest);
}

/** The request with this id, or undefined when there is none. */
export async function getRequest(id: string): Promise<WorkRequest | undefined> {
  // Request-time data, like listRequests().
  await io();
  if (!isId(id)) return undefined;
  const [row] = await query(`select ${COLUMNS} from requests where id = $1`, [
    id,
  ]);
  return row ? toRequest(row) : undefined;
}

/**
 * Whether a request with this id exists. For Proxy, which runs before any
 * page renders and so can't use getRequest's request-time marker.
 */
export async function requestExists(id: string): Promise<boolean> {
  if (!isId(id)) return false;
  const rows = await query(`select 1 from requests where id = $1`, [id]);
  return rows.length > 0;
}

const StatusSchema = z.enum(STATUSES);

export type UpdateRequestStatusResult =
  | { success: true; request: WorkRequest }
  | { success: false; reason: "invalid-status" | "not-found" };

/** Checks the status against the schema and, if it is valid, sets it on the request. */
export async function updateRequestStatus(
  id: string,
  status: unknown,
): Promise<UpdateRequestStatusResult> {
  const parsed = StatusSchema.safeParse(status);
  if (!parsed.success) return { success: false, reason: "invalid-status" };
  if (!isId(id)) return { success: false, reason: "not-found" };

  const [row] = await query(
    `update requests set status = $2 where id = $1 returning ${COLUMNS}`,
    [id, parsed.data],
  );
  if (!row) return { success: false, reason: "not-found" };
  return { success: true, request: toRequest(row) };
}
