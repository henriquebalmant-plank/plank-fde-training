import { beforeEach, expect, test } from "vitest";

import { allow } from "./rate-limit";

const store = globalThis as {
  __workbotBuckets?: { byKey: Map<string, unknown> };
};
beforeEach(() => {
  delete store.__workbotBuckets;
});

const options = { limit: 20, per: 5 * 60_000 };
/** How many of `count` calls at one moment are allowed. */
const burst = (key: string, count: number, now: number) =>
  Array.from({ length: count }, () => allow(key, { ...options, now })).filter(
    Boolean,
  ).length;

test("allows the limit at once, then refuses", () => {
  expect(burst("a", 21, 0)).toBe(20);
  expect(allow("a", { ...options, now: 0 })).toBe(false);
});

test("gives each key its own bucket", () => {
  burst("a", 20, 0);
  expect(allow("b", { ...options, now: 0 })).toBe(true);
});

test("refills one token every 15 seconds", () => {
  burst("a", 20, 0);
  expect(allow("a", { ...options, now: 14_999 })).toBe(false);
  expect(burst("a", 5, 15_000)).toBe(1);
  expect(burst("a", 5, 45_000)).toBe(2);
});

test("never holds more than the limit", () => {
  burst("a", 20, 0);
  expect(burst("a", 50, 60 * 60_000)).toBe(20);
});

test("drops full buckets and keeps the others", () => {
  allow("old", { ...options, now: 0 });
  burst("busy", 20, 0);
  // "old" was full again after 15 seconds; "busy" needs the whole 5 minutes.
  allow("new", { ...options, now: 60_000 });
  expect([...store.__workbotBuckets!.byKey.keys()]).toEqual(["busy", "new"]);
  expect(burst("busy", 20, 60_000)).toBe(4);
});
