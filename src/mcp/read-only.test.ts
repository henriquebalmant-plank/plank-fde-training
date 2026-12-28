import { PGlite } from "@electric-sql/pglite";
import { beforeEach, describe, expect, test } from "vitest";

import type { Query } from "./database";
import { readOnlyQuery, type Begin } from "./read-only";

/** PGlite's transaction, shaped like postgres.js's sql.begin. */
function beginOn(pg: PGlite): Begin {
  return (mode, body) =>
    pg.transaction(async (transaction) => {
      await transaction.exec(`set transaction ${mode}`);
      return body({
        // query() uses the extended protocol, as { simple: false } asks for.
        unsafe: async (text, params) =>
          (await transaction.query<Record<string, unknown>>(text, params)).rows,
      });
    });
}

let pg: PGlite;
let query: Query;

beforeEach(async () => {
  pg = new PGlite("memory://");
  await pg.exec("create table notes (body text)");
  // The guard mcp/database.ts puts on its connection.
  await pg.exec("set default_transaction_read_only = on");
  query = readOnlyQuery(beginOn(pg));
});

const storedNotes = async () => (await pg.query("select * from notes")).rows;

describe("readOnlyQuery", () => {
  test("refuses a write after a query turned the read-only default off", async () => {
    await query("set default_transaction_read_only = off");

    await expect(query("insert into notes values ('hi')")).rejects.toThrow(
      /read-only transaction/,
    );
    expect(await storedNotes()).toEqual([]);
  });

  test("refuses two statements in one query", async () => {
    await expect(
      query("set transaction read write; insert into notes values (1)"),
    ).rejects.toThrow(/multiple commands/);
    expect(await storedNotes()).toEqual([]);
  });

  test("refuses to turn its own transaction read-write", async () => {
    await expect(query("set transaction read write")).rejects.toThrow(
      /must be set before any query/,
    );
  });

  test("still returns the rows of a select with parameters", async () => {
    await expect(
      query("select $1::int as n, $2::text as word", [7, "seven"]),
    ).resolves.toEqual([{ n: 7, word: "seven" }]);
  });

  test("sets a statement timeout inside each transaction", async () => {
    const calls: unknown[] = [];
    const recording: Begin = async (mode, body) => {
      calls.push(["begin", mode]);
      const rows = await body({
        unsafe: async (text, params, options) => {
          calls.push([text, params, options]);
          return [];
        },
      });
      calls.push(["end"]);
      return rows;
    };
    const recorded = readOnlyQuery(recording);

    await recorded("select 1");
    await recorded("select 2");

    const transaction = (text: string) => [
      ["begin", "read only"],
      [
        "select set_config('statement_timeout', $1, true)",
        ["10000"],
        { simple: false },
      ],
      [text, [], { simple: false }],
      ["end"],
    ];
    expect(calls).toEqual([
      ...transaction("select 1"),
      ...transaction("select 2"),
    ]);
  });
});
