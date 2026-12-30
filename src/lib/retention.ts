// What the nightly job deletes (src/inngest/retention.ts). This list is the one
// place that says so: a table whose rows should go gets a line here. How long
// they stay is `retention` in content/defaults.json, which a customer's file
// may shorten.
import { FINISHED_STATUSES } from "./inbox-model";
import type { Settings } from "./settings";
import type { Query } from "./tools";

type Windows = Settings["retention"];

type Rule = {
  /** Names the count in the job's result. */
  name: string;
  /** How many days the data stays: $1. Without one, the row says when it ends. */
  window?: keyof Windows;
  /** Deletes or clears old data. Without `returning`, which apply() adds. */
  statement: string;
};

const OLDER = "< now() - make_interval(days => $1::int)";

export const RULES: readonly Rule[] = [
  {
    name: "traces",
    window: "tracesDays",
    statement: `delete from traces where at ${OLDER}`,
  },
  {
    name: "cacheReads",
    window: "measurementsDays",
    statement: `delete from cache_reads where at ${OLDER}`,
  },
  {
    name: "syncLog",
    window: "measurementsDays",
    statement: `delete from sync_log where at ${OLDER}`,
  },
  {
    // The file only. updated_at is when the run ended: nothing changes a
    // document after that.
    name: "files",
    window: "documentsDays",
    statement: `update inbox set bytes = null
      where bytes is not null and updated_at ${OLDER}
        and status in (${FINISHED_STATUSES.map((s) => `'${s}'`).join(", ")})`,
  },
  {
    name: "sessions",
    statement: "delete from sessions where expires_at <= now()",
  },
];

/** Runs one rule, and returns how many rows it deleted or cleared. */
export async function apply(
  db: Query,
  { window, statement }: Rule,
  windows: Windows,
): Promise<number> {
  const [{ count }] = await db<{ count: number }>(
    `with old as (${statement} returning 1)
     select count(*)::int as count from old`,
    window ? [windows[window]] : [],
  );
  return count;
}
