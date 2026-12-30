import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import { cached, cacheSummary, type CacheOptions } from "./cache";
import { query } from "./db";

const HOUR = 60 * 60_000;

/** What cached() handed over to run in the background. */
let tasks: (() => Promise<void>)[] = [];
const options = (tenant = "a"): CacheOptions => ({
  db: query,
  tenant,
  background: (task) => tasks.push(task),
});
async function runTasks() {
  for (const task of tasks.splice(0)) await task();
}

const reads = () =>
  query(
    `select tenant, outcome, age_seconds as age from cache_reads order by id`,
  );

beforeEach(async () => {
  tasks = [];
  await query("delete from cache");
  await query("delete from cache_reads");
  // Only the clock: the database needs real timers.
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-01T14:02:00Z") });
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const later = (ms: number) => vi.setSystemTime(Date.now() + ms);

describe("cached", () => {
  test("a miss, a hit, a stale read that starts the replacement, a hit on the new value", async () => {
    const fetch = vi.fn<() => Promise<string>>();
    fetch.mockResolvedValueOnce("old").mockResolvedValueOnce("new");
    const read = () => cached(options(), "page", HOUR, fetch);
    const first = new Date();

    expect(await read()).toEqual({
      value: "old",
      fetchedAt: first,
      outcome: "miss",
    });
    later(10 * 60_000);
    expect(await read()).toEqual({
      value: "old",
      fetchedAt: first,
      outcome: "hit",
    });
    expect(fetch).toHaveBeenCalledOnce();
    expect(tasks).toHaveLength(0);

    later(50 * 60_000);
    // The old value comes back before the replacement has even run.
    expect(await read()).toEqual({
      value: "old",
      fetchedAt: first,
      outcome: "stale",
    });
    expect(fetch).toHaveBeenCalledOnce();
    expect(tasks).toHaveLength(1);
    const second = new Date();
    await runTasks();

    later(60_000);
    expect(await read()).toEqual({
      value: "new",
      fetchedAt: second,
      outcome: "hit",
    });
    expect(fetch).toHaveBeenCalledTimes(2);

    expect(await reads()).toEqual([
      { tenant: "a", outcome: "miss", age: 0 },
      { tenant: "a", outcome: "hit", age: 600 },
      { tenant: "a", outcome: "stale", age: 3600 },
      { tenant: "a", outcome: "hit", age: 60 },
    ]);
    // 2 hits of 4 reads. The ages served are 60, 600 and 3600 seconds.
    expect(await cacheSummary(query)).toEqual({
      reads: 4,
      hitRate: 0.5,
      medianAgeSeconds: 600,
    });
  });

  test("starts the replacement itself without a background function", async () => {
    const fetch = vi.fn(async () => "page");
    const read = () => cached({ db: query, tenant: "a" }, "page", HOUR, fetch);
    await read();
    later(HOUR);
    expect((await read()).outcome).toBe("stale");
    await vi.waitFor(async () => expect((await read()).outcome).toBe("hit"));
  });

  test("two tenants never share a value", async () => {
    const read = (tenant: string) =>
      cached(options(tenant), "page", HOUR, async () => `for ${tenant}`);
    expect(await read("a")).toMatchObject({ value: "for a", outcome: "miss" });
    expect(await read("b")).toMatchObject({ value: "for b", outcome: "miss" });
    expect(await read("a")).toMatchObject({ value: "for a", outcome: "hit" });
    expect(await read("b")).toMatchObject({ value: "for b", outcome: "hit" });
  });

  test("never stores a failed fetch", async () => {
    const fetch = vi.fn<() => Promise<string>>();
    fetch.mockRejectedValueOnce(new Error("HTTP 500"));
    fetch.mockResolvedValueOnce("page");
    const read = () => cached(options(), "page", HOUR, fetch);
    await expect(read()).rejects.toThrow("HTTP 500");
    expect(await query("select * from cache")).toEqual([]);
    expect(await read()).toMatchObject({ value: "page", outcome: "miss" });
  });

  test("a failed replacement keeps the old value, and the next read tries again", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const fetch = vi.fn<() => Promise<string>>();
    fetch.mockResolvedValueOnce("old");
    fetch.mockRejectedValueOnce(new Error("HTTP 500"));
    fetch.mockResolvedValueOnce("new");
    const read = () => cached(options(), "page", HOUR, fetch);
    const { fetchedAt } = await read();
    later(HOUR);
    await read();
    await runTasks();
    expect(error).toHaveBeenCalledOnce();

    expect(await read()).toEqual({ value: "old", fetchedAt, outcome: "stale" });
    await runTasks();
    expect(await read()).toMatchObject({ value: "new", outcome: "hit" });
  });

  test("still fetches when the database is down", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const db = async () => {
      throw new Error("connection refused");
    };
    const result = await cached(
      { db, tenant: "a" },
      "page",
      HOUR,
      async () => "page",
    );
    expect(result).toMatchObject({ value: "page", outcome: "miss" });
  });
});

test("cacheSummary has no median until the cache has answered a read", async () => {
  const none = { reads: 0, hitRate: 0, medianAgeSeconds: null };
  expect(await cacheSummary(query)).toEqual(none);
  await cached(options(), "page", HOUR, async () => "page");
  expect(await cacheSummary(query)).toEqual({ ...none, reads: 1 });
});
