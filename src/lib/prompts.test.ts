import { randomUUID } from "node:crypto";

import { PGlite } from "@electric-sql/pglite";
import { vector } from "@electric-sql/pglite-pgvector";
import { beforeAll, beforeEach, describe, expect, test } from "vitest";

import {
  addVersion,
  promptOf,
  seedPrompt,
  setShares,
  SYSTEM,
  versionOf,
  versions,
} from "./prompts";
import { SCHEMA } from "./schema";
import type { Query } from "./tools";

let db: Query;

beforeAll(async () => {
  const pg = new PGlite("memory://", { extensions: { vector } });
  for (const statement of SCHEMA) await pg.query(statement);
  db = async <T extends Record<string, unknown>>(
    text: string,
    params: unknown[] = [],
  ) => (await pg.query<T>(text, params)).rows;
});

beforeEach(() => db("delete from prompts"));

const tenants = Array.from({ length: 200 }, (_, i) => `tenant-${i}`);

/** How many of the 200 tenants get each version. */
async function spread(): Promise<Record<number, number>> {
  const counts: Record<number, number> = {};
  for (const tenant of tenants) {
    const { version } = await promptOf(db, SYSTEM, tenant, "One");
    counts[version] = (counts[version] ?? 0) + 1;
  }
  return counts;
}

describe("seeding", () => {
  test("the first request stores version 1 with all the traffic", async () => {
    expect(await promptOf(db, SYSTEM, "a", "One")).toEqual({
      version: 1,
      text: "One",
      label: "workbot/system@1",
    });
    expect(await versions(db, SYSTEM)).toEqual([
      {
        name: SYSTEM,
        version: 1,
        text: "One",
        note: expect.any(String),
        share: 100,
        createdAt: expect.any(Date),
      },
    ]);
  });

  test("two first requests at once store one version", async () => {
    const both = await Promise.all([
      promptOf(db, SYSTEM, "a", "One"),
      promptOf(db, SYSTEM, "b", "One"),
    ]);
    expect(both.map(({ version }) => version)).toEqual([1, 1]);
    expect(await versions(db, SYSTEM)).toHaveLength(1);
  });

  test("a later seed changes nothing", async () => {
    await seedPrompt(db, SYSTEM, "One");
    await seedPrompt(db, SYSTEM, "Edited in the code");
    expect((await promptOf(db, SYSTEM, "a", "Edited in the code")).text).toBe(
      "One",
    );
  });
});

describe("addVersion", () => {
  test("gives a new version no traffic", async () => {
    await seedPrompt(db, SYSTEM, "One");
    expect(await addVersion(db, SYSTEM, "Two", "Shorter")).toMatchObject({
      version: 2,
      text: "Two",
      note: "Shorter",
      share: 0,
    });
    expect(await spread()).toEqual({ 1: 200 });
    expect((await versions(db, SYSTEM)).map((v) => v.version)).toEqual([2, 1]);
    expect((await versionOf(db, SYSTEM, 2))?.text).toBe("Two");
    expect(await versionOf(db, SYSTEM, 3)).toBeUndefined();
  });

  test("numbers two calls at once apart", async () => {
    await seedPrompt(db, SYSTEM, "One");
    const added = await Promise.all([
      addVersion(db, SYSTEM, "A", ""),
      addVersion(db, SYSTEM, "B", ""),
    ]);
    expect(added.map(({ version }) => version).sort()).toEqual([2, 3]);
  });

  // PGlite runs one statement at a time, so the lost race is played here.
  test("picks again when another call took the number", async () => {
    await seedPrompt(db, SYSTEM, "One");
    let lost = false;
    const racing: Query = async (text, params) => {
      if (text.startsWith("insert") && !lost) {
        lost = true;
        return [];
      }
      return db(text, params);
    };
    expect((await addVersion(racing, SYSTEM, "Two", "")).version).toBe(2);
    expect(lost).toBe(true);
  });

  test("refuses a prompt that was never seeded", async () => {
    await expect(addVersion(db, "other", "One", "")).rejects.toThrow(
      "no prompt named other",
    );
  });
});

describe("setShares", () => {
  beforeEach(async () => {
    await seedPrompt(db, SYSTEM, "One");
    await addVersion(db, SYSTEM, "Two", "");
  });

  const shares = async () =>
    Object.fromEntries(
      (await versions(db, SYSTEM)).map((v) => [v.version, v.share]),
    );

  test("splits 200 tenants on 50/50 with more than 60 on each", async () => {
    await setShares(db, SYSTEM, { 1: 50, 2: 50 });
    const counts = await spread();
    expect(counts[1]).toBeGreaterThan(60);
    expect(counts[2]).toBeGreaterThan(60);
  });

  test("splits visitor ids, which are UUIDs, as well", async () => {
    await setShares(db, SYSTEM, { 1: 50, 2: 50 });
    let first = 0;
    for (let i = 0; i < 1000; i++) {
      const { version } = await promptOf(db, SYSTEM, randomUUID(), "One");
      if (version === 1) first++;
    }
    // 500 expected; 8 standard deviations either way.
    expect(first).toBeGreaterThan(370);
    expect(first).toBeLessThan(630);
  });

  test("keeps each tenant on one version", async () => {
    await setShares(db, SYSTEM, { 1: 50, 2: 50 });
    for (const tenant of tenants.slice(0, 20)) {
      const first = await promptOf(db, SYSTEM, tenant, "One");
      expect(await promptOf(db, SYSTEM, tenant, "One")).toEqual(first);
    }
  });

  test("rolls back: versions left out get 0", async () => {
    await setShares(db, SYSTEM, { 2: 100 });
    expect(await spread()).toEqual({ 2: 200 });
    await setShares(db, SYSTEM, { 1: 100 });
    expect(await shares()).toEqual({ 1: 100, 2: 0 });
  });

  test("leaves other prompts alone", async () => {
    await seedPrompt(db, "other", "Other");
    await setShares(db, SYSTEM, { 2: 100 });
    expect((await versionOf(db, "other", 1))?.share).toBe(100);
  });

  test.each<[string, Record<number, number>, string]>([
    ["a total under 100", { 1: 50, 2: 40 }, "total 100, not 90"],
    ["a total over 100", { 1: 60, 2: 60 }, "total 100, not 120"],
    ["no shares", {}, "total 100, not 0"],
    ["a negative share", { 1: 110, 2: -10 }, "whole number"],
    ["a fraction", { 1: 49.5, 2: 50.5 }, "whole number"],
    ["an unknown version", { 1: 50, 7: 50 }, "no version 7"],
  ])("refuses %s and changes nothing", async (_name, split, message) => {
    await expect(setShares(db, SYSTEM, split)).rejects.toThrow(message);
    expect(await shares()).toEqual({ 1: 100, 2: 0 });
  });
});
