import { PGlite } from "@electric-sql/pglite";
import { vector } from "@electric-sql/pglite-pgvector";
import { beforeAll, describe, expect, test } from "vitest";

import { SCHEMA } from "../schema";
import type { Query } from "../tools";
import { MAX_NOTE_LENGTH, saveNote, saveNoteTool } from "./notes";

// An in-memory database running the real schema.
let query: Query;

beforeAll(async () => {
  const pg = new PGlite("memory://", { extensions: { vector } });
  for (const statement of SCHEMA) await pg.query(statement);
  query = async <T extends Record<string, unknown>>(
    text: string,
    params: unknown[] = [],
  ) => (await pg.query<T>(text, params)).rows;
});

describe("saveNote", () => {
  test("inserts the note and returns it with an id and a timestamp", async () => {
    const note = await saveNote(query, "The Q3 offsite is in Lisbon");

    expect(note.id).toMatch(/^[0-9a-f-]{36}$/);
    expect(note.text).toBe("The Q3 offsite is in Lisbon");
    expect(note.created_at).toBeInstanceOf(Date);
    const rows = await query("select text from notes where id = $1", [note.id]);
    expect(rows).toEqual([{ text: "The Q3 offsite is in Lisbon" }]);
  });

  test("passes the text as a parameter, never in the SQL", async () => {
    const calls: { text: string; params?: unknown[] }[] = [];
    const fake = (async (text: string, params?: unknown[]) => {
      calls.push({ text, params });
      return [{ id: "n1", text: params?.[0], created_at: new Date() }];
    }) as Query;

    await saveNote(fake, "'); drop table notes; --");

    expect(calls).toHaveLength(1);
    expect(calls[0].text).toMatch(/^insert into notes \(text\) values \(\$1\)/);
    expect(calls[0].params).toEqual(["'); drop table notes; --"]);
  });
});

describe("save_note tool", () => {
  const input = (value: unknown) => saveNoteTool(query).input.safeParse(value);

  test("is named save_note and says to call it when asked to remember", () => {
    const tool = saveNoteTool(query);
    expect(tool.name).toBe("save_note");
    expect(tool.description).toMatch(/remember/);
  });

  test("saves the note and confirms with its id", async () => {
    const tool = saveNoteTool(query);
    const result = await tool.run({ text: "Dana prefers email" });

    const id = /^Saved note ([0-9a-f-]{36})\.$/.exec(result)?.[1];
    expect(id).toBeDefined();
    const rows = await query("select text from notes where id = $1", [id]);
    expect(rows).toEqual([{ text: "Dana prefers email" }]);
  });

  test("trims the text and refuses an empty or oversized note", () => {
    expect(input({ text: "  hi  " }).data).toEqual({ text: "hi" });
    expect(input({ text: "   " }).success).toBe(false);
    expect(input({}).success).toBe(false);
    expect(input({ text: "x".repeat(MAX_NOTE_LENGTH + 1) }).success).toBe(
      false,
    );
  });
});
