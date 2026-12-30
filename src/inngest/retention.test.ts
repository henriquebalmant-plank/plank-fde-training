import { InngestTestEngine } from "@inngest/test";
import { beforeEach, expect, test } from "vitest";

import { retention } from "@/inngest/retention";
import { createUser, issueKey, startSession } from "@/lib/auth";
import { query } from "@/lib/db";
import { fileOf, getItem, receive, updateItem } from "@/lib/inbox";
import { INBOX_STATUSES, type InboxStatus } from "@/lib/inbox-model";
import { apply, RULES } from "@/lib/retention";

const run = async () =>
  (
    await new InngestTestEngine({ function: retention }).execute({
      events: [{ name: "inngest/scheduled.timer", data: {} }],
    })
  ).result;

const NOTHING = { traces: 0, cacheReads: 0, syncLog: 0, files: 0, sessions: 0 };

beforeEach(async () => {
  for (const table of ["traces", "cache_reads", "sync_log", "inbox", "users"]) {
    await query(`delete from ${table}`);
  }
});

/** A row in each table of measurements, this many days old. */
async function measure(days: number) {
  const at = `now() - make_interval(days => ${days})`;
  await query(
    `insert into traces (at, caller, name, model, input, output, cached, dollars, ok)
     values (${at}, 'c', '${days}', 'm', 1, 1, 0, 0, true)`,
  );
  await query(
    `insert into cache_reads (at, caller, outcome, age_seconds)
     values (${at}, '${days}', 'hit', 1)`,
  );
  await query(
    `insert into sync_log (at, kind, ticket_id) values (${at}, 'gone', '${days}')`,
  );
}

const left = async (table: string, column: string) =>
  (await query(`select ${column} as days from ${table} order by at`)).map(
    ({ days }) => Number(days),
  );

/** A document whose last change was this many days ago. */
async function document(status: InboxStatus, days: number): Promise<string> {
  const { id } = await receive({
    name: `${status}.pdf`,
    mediaType: "application/pdf",
    data: new TextEncoder().encode("%PDF-1.7"),
  });
  await updateItem(id, { status, confidence: { total: 0.9 } });
  await query(
    `update inbox set created_at = now() - interval '100 days',
       updated_at = now() - make_interval(days => $2::int) where id = $1`,
    [id, days],
  );
  return id;
}

test("runs every night, apart from the reconciliation", () => {
  expect(retention.opts.triggers).toMatchObject([{ cron: "20 4 * * *" }]);
});

test("old rows go, new ones stay, and a second run deletes nothing", async () => {
  for (const days of [120, 91, 89, 31, 29, 0]) await measure(days);

  expect(await run()).toEqual({
    ...NOTHING,
    traces: 2,
    cacheReads: 4,
    syncLog: 4,
  });
  expect(await left("traces", "name")).toEqual([89, 31, 29, 0]);
  expect(await left("cache_reads", "caller")).toEqual([29, 0]);
  expect(await left("sync_log", "ticket_id")).toEqual([29, 0]);

  expect(await run()).toEqual(NOTHING);
});

test("a finished document loses its file and keeps its record", async () => {
  const old = await document("stored", 31);
  const recent = await document("stored", 29);
  const before = await getItem(old);

  expect(await run()).toEqual({ ...NOTHING, files: 1 });
  expect(await fileOf(old)).toBeUndefined();
  expect(await getItem(old)).toEqual(before);
  expect(await fileOf(recent)).toBeDefined();

  expect(await run()).toEqual(NOTHING);
});

test("only a document whose run has ended loses its file", async () => {
  const gone: InboxStatus[] = [];
  const ids = new Map<InboxStatus, string>();
  for (const status of INBOX_STATUSES) {
    ids.set(status, await document(status, 400));
  }
  await run();
  for (const [status, id] of ids) if (!(await fileOf(id))) gone.push(status);
  expect(gone).toEqual(["stored", "rejected", "expired", "failed"]);
});

test("an expired session goes, and the key and a live session stay", async () => {
  const { id } = await createUser(query, { name: "Dana", role: "viewer" });
  const { key } = await issueKey(query, id);
  await startSession(query, key);
  await query("update sessions set expires_at = now() - interval '1 second'");
  await startSession(query, key);

  expect(await run()).toEqual({ ...NOTHING, sessions: 1 });
  expect(
    await query("select expires_at > now() as live from sessions"),
  ).toEqual([{ live: true }]);
  expect(await query("select id from keys")).toHaveLength(1);

  expect(await run()).toEqual(NOTHING);
});

test("a shorter window deletes more", async () => {
  await measure(10);
  const traces = RULES.find(({ name }) => name === "traces")!;
  const windows = { tracesDays: 7, measurementsDays: 30, documentsDays: 30 };
  expect(await apply(query, traces, windows)).toBe(1);
});
