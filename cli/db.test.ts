import { describe, expect, test } from "vitest";

import { saveNote } from "../src/lib/tools/notes";
import { createQuery, query } from "./db";

describe("cli query function", () => {
  test("opens an in-memory database with the schema and saves a note", async () => {
    const memory = createQuery("memory://");
    const note = await saveNote(memory, "Ship WB-28 on Monday");

    const rows = await memory("select text from notes where id = $1", [
      note.id,
    ]);
    expect(rows).toEqual([{ text: "Ship WB-28 on Monday" }]);
  });

  test("reads the URL when it first queries, not when it is created", async () => {
    let url = "postgres://never-used";
    const late = createQuery(() => url);
    url = "memory://";
    await expect(late("select count(*)::int as n from notes")).resolves.toEqual(
      [{ n: 0 }],
    );
  });

  test("closes, also before any query", async () => {
    const memory = createQuery("memory://");
    await memory.close();
    await memory("select 1");
    await memory.close();
  });

  test("the chat's query function works on the test database", async () => {
    await expect(query("select 1 as one")).resolves.toEqual([{ one: 1 }]);
  });
});
