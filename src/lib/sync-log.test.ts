import { beforeEach, expect, test } from "vitest";

import { query } from "./db";
import { countDrift, logDrift, logLag, medianLags } from "./sync-log";

const DAY = 24;

/** A ticket that changed so many seconds ago. */
const changed = (seconds: number, id = "github#1") => ({
  id,
  updatedAt: new Date(Date.now() - seconds * 1000).toISOString(),
});

const lags = async () =>
  (
    await query<{ lag_seconds: number }>(
      "select lag_seconds from sync_log order by id",
    )
  ).map((row) => row.lag_seconds);

/** Ages every row in the log. */
const age = (hours: number) =>
  query("update sync_log set at = at - make_interval(hours => $1::int)", [
    hours,
  ]);

beforeEach(async () => {
  await query("delete from sync_log");
});

test("logs each change's lag in whole seconds", async () => {
  await logLag(query, "pull", [changed(75), changed(600, "github#2")]);

  const [first, second] = await lags();
  // A slow machine can add a second or two.
  expect(first).toBeGreaterThanOrEqual(75);
  expect(first).toBeLessThan(80);
  expect(second).toBeGreaterThanOrEqual(600);
  expect(second).toBeLessThan(605);
});

test("holds the lag of a change that is years old", async () => {
  const years = 10 * 365 * 24 * 60 * 60;
  await logLag(query, "pull", [changed(years)]);

  expect((await lags())[0]).toBeGreaterThanOrEqual(years);
});

test("counts a change from the future as 0", async () => {
  await logLag(query, "webhook", [changed(-30)]);

  expect(await lags()).toEqual([0]);
});

test("logs nothing for no change", async () => {
  await logLag(query, "pull", []);
  await logDrift(query, "gone", []);

  expect(await query("select 1 from sync_log")).toEqual([]);
});

test("gives the median lag by path", async () => {
  await logLag(query, "webhook", [changed(-1), changed(-1), changed(9000)]);
  await logLag(query, "pull", [changed(100), changed(300)]);

  const medians = await medianLags(query, DAY);

  expect(medians.webhook).toBe(0);
  // Between the two: 200, or a little more on a slow machine.
  expect(medians.pull).toBeGreaterThanOrEqual(200);
  expect(medians.pull).toBeLessThan(205);
});

test("has no median for a path without a change in the period", async () => {
  await logLag(query, "webhook", [changed(5)]);
  await age(DAY + 1);

  expect(await medianLags(query, DAY)).toEqual({ webhook: null, pull: null });
});

test("counts the drift of the period, which has no lag", async () => {
  await logDrift(query, "gone", ["github#7"]);
  await age(DAY + 1);
  await logDrift(query, "missed", ["github#1", "github#2"]);
  await logDrift(query, "gone", ["github#3"]);

  expect(await countDrift(query, DAY)).toEqual({ missed: 2, gone: 1 });
  expect(await medianLags(query, DAY)).toEqual({ webhook: null, pull: null });
});
