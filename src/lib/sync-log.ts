// How fresh the copy of the tickets is: the lag of each change that reached it,
// and the drift that reconciliation found. The terminal chat loads this through
// tickets.ts, so it imports neither `server-only` nor `@/lib/config`.
import type { Query } from "./tools";

/** How a change reached the copy. */
export type SyncPath = "webhook" | "pull";

/** missed: the row was older than the system's. gone: no longer listed there. */
export type Drift = "missed" | "gone";

/**
 * Logs how long each change took to reach the copy: from the ticketing system's
 * time of the change to the database's now. The two clocks can differ, so a
 * change from the future counts as 0. In seconds: a lag in milliseconds passes
 * 32 bits after 25 days.
 */
export async function logLag(
  db: Query,
  path: SyncPath,
  tickets: { id: string; updatedAt: string }[],
): Promise<void> {
  if (tickets.length === 0) return;
  const rows = tickets.map(({ id, updatedAt }) => ({ id, updatedAt }));
  // The array itself: both drivers serialize a value bound to jsonb.
  await db(
    `insert into sync_log (kind, ticket_id, lag_seconds)
     select $1, id,
       greatest(0, round(extract(epoch from now() - "updatedAt")))::int
     from jsonb_to_recordset($2::jsonb)
       as change (id text, "updatedAt" timestamptz)`,
    [path, rows],
  );
}

/** Logs the rows that reconciliation had to fix. */
export async function logDrift(
  db: Query,
  drift: Drift,
  ids: string[],
): Promise<void> {
  if (ids.length === 0) return;
  await db(
    `insert into sync_log (kind, ticket_id)
     select $1, id from jsonb_array_elements_text($2::jsonb) as id`,
    [drift, ids],
  );
}

/** The median lag by path over the last `hours`, null for one without a change. */
export async function medianLags(
  db: Query,
  hours: number,
): Promise<Record<SyncPath, number | null>> {
  const rows = await db<{ kind: SyncPath; seconds: number }>(
    `select kind,
       percentile_cont(0.5) within group (order by lag_seconds) as seconds
     from sync_log
     where kind in ('webhook', 'pull')
       and at > now() - make_interval(hours => $1::int)
     group by kind`,
    [hours],
  );
  const seconds = (path: SyncPath) =>
    rows.find(({ kind }) => kind === path)?.seconds ?? null;
  return { webhook: seconds("webhook"), pull: seconds("pull") };
}

/** How many rows reconciliation found missed and gone in the last `hours`. */
export async function countDrift(
  db: Query,
  hours: number,
): Promise<Record<Drift, number>> {
  const [counts] = await db<Record<Drift, number>>(
    `select count(*) filter (where kind = 'missed')::int as missed,
       count(*) filter (where kind = 'gone')::int as gone
     from sync_log
     where at > now() - make_interval(hours => $1::int)`,
    [hours],
  );
  return counts;
}
