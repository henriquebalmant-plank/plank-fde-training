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

  test("reads DATABASE_URL, which is memory:// under vitest", async () => {
    expect(process.env.DATABASE_URL).toBe("memory://");
    await expect(
      query("select count(*)::int as n from notes"),
    ).resolves.toEqual([{ n: 0 }]);
  });
});
