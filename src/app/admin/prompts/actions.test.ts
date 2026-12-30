import { inspect } from "node:util";

import { beforeEach, describe, expect, test, vi } from "vitest";

import { query } from "@/lib/db";
import { asOwner } from "@/lib/fixtures/database";
import { addVersion, seedPrompt, SYSTEM, versions } from "@/lib/prompts";

import { createVersion, saveSplit } from "./actions";
import { MAX_NOTE, MAX_TEXT } from "./limits";

const { refresh, env } = vi.hoisted(() => ({
  refresh: vi.fn(),
  env: { current: "local" },
}));
vi.mock("next/cache", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/cache")>()),
  refresh,
}));
vi.mock("@/lib/config", async (importOriginal) => {
  const { config } = await importOriginal<typeof import("@/lib/config")>();
  return {
    config: {
      ...config,
      get environment() {
        return env.current;
      },
    },
  };
});

function form(fields: Record<string, string>): FormData {
  const data = new FormData();
  for (const [name, value] of Object.entries(fields)) data.set(name, value);
  return data;
}

/** The shares by version: { 1: 100, 2: 0 }. */
async function shares(): Promise<Record<number, number>> {
  const rows = await versions(query, SYSTEM);
  return Object.fromEntries(rows.map((row) => [row.version, row.share]));
}

beforeEach(async () => {
  env.current = "local";
  refresh.mockClear();
  await query("delete from prompts");
  await seedPrompt(query, SYSTEM, "First text.");
  await addVersion(query, SYSTEM, "Second text.", "Adds a rule.");
});

describe("saveSplit", () => {
  test("saves a split that totals 100 and refreshes the page", async () => {
    const state = await saveSplit(
      {},
      form({ "share-1": "50", "share-2": "50" }),
    );

    expect(state).toEqual({});
    expect(await shares()).toEqual({ 1: 50, 2: 50 });
    expect(refresh).toHaveBeenCalledOnce();
  });

  test("rolls back with 100 for version 1", async () => {
    await saveSplit({}, form({ "share-1": "50", "share-2": "50" }));
    await saveSplit({}, form({ "share-1": "100", "share-2": "0" }));

    expect(await shares()).toEqual({ 1: 100, 2: 0 });
  });

  test("refuses another total and gives back what was typed", async () => {
    const state = await saveSplit(
      {},
      form({ "share-1": "50", "share-2": "40" }),
    );

    expect(state).toEqual({
      error: "The split adds up to 90%. It must add up to 100%.",
      values: { 1: "50", 2: "40" },
    });
    expect(await shares()).toEqual({ 1: 100, 2: 0 });
    expect(refresh).not.toHaveBeenCalled();
  });

  test.each(["", "-10", "33.5", "101", "1e2", "ten"])(
    "refuses a share of %j",
    async (share) => {
      const state = await saveSplit(
        {},
        form({ "share-1": "100", "share-2": share }),
      );

      expect(state.error).toBe(
        "Each share must be a whole number from 0 to 100.",
      );
      expect(await shares()).toEqual({ 1: 100, 2: 0 });
    },
  );

  test("reports a split for a version that doesn't exist", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});

    const state = await saveSplit(
      {},
      form({ "share-1": "50", "share-7": "50" }),
    );

    expect(state).toEqual({
      error: "The split wasn't saved. Reload the page and try again.",
      values: { 1: "50", 7: "50" },
    });
    expect(await shares()).toEqual({ 1: 100, 2: 0 });
    expect(refresh).not.toHaveBeenCalled();
    error.mockRestore();
  });

  test("changes nothing on production", async () => {
    env.current = "production";
    const state = await saveSplit(
      {},
      form({ "share-1": "0", "share-2": "100" }),
    );

    expect(state.error).toBe("Prompts are read-only on production.");
    expect(await shares()).toEqual({ 1: 100, 2: 0 });
  });
});

describe("createVersion", () => {
  test("adds a version without traffic, with plain line breaks", async () => {
    const state = await createVersion(
      {},
      form({ note: " Shorter. ", text: "One.\r\n\r\nTwo.\r\n" }),
    );

    expect(state).toEqual({});
    expect((await versions(query, SYSTEM))[0]).toMatchObject({
      version: 3,
      note: "Shorter.",
      text: "One.\n\nTwo.",
      share: 0,
    });
    expect(refresh).toHaveBeenCalledOnce();
  });

  test("refuses an empty note and text and gives back what was typed", async () => {
    const state = await createVersion({}, form({ note: " ", text: "" }));

    expect(state).toEqual({
      errors: {
        note: ["Say what changed."],
        text: ["Write the instructions."],
      },
      values: { note: " ", text: "" },
    });
    expect(await versions(query, SYSTEM)).toHaveLength(2);
  });

  test("refuses a note or a text over its limit", async () => {
    const state = await createVersion(
      {},
      form({ note: "x".repeat(MAX_NOTE + 1), text: "x".repeat(MAX_TEXT + 1) }),
    );

    expect(state.errors).toEqual({
      note: ["Use 200 characters or fewer."],
      text: ["Use 8,000 characters or fewer."],
    });
    expect(await versions(query, SYSTEM)).toHaveLength(2);
  });

  /** Runs `run` while every query on the prompts table fails. */
  async function withoutPrompts<T>(run: () => Promise<T>): Promise<T> {
    await asOwner(query, "alter table prompts rename to prompts_away");
    try {
      return await run();
    } finally {
      await asOwner(query, "alter table prompts_away rename to prompts");
    }
  }

  test("gives back the typed version when it can't be saved", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const typed = { note: "Shorter.", text: "Answer in one line." };

    const state = await withoutPrompts(() => createVersion({}, form(typed)));

    expect(state).toEqual({
      error: "The version wasn't saved. Try again.",
      values: typed,
    });
    expect(refresh).not.toHaveBeenCalled();
    error.mockRestore();
  });

  test("doesn't log the prompt's text when saving fails", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const text = "Never quote the salary bands.";
    // Only the insert of version 3 fails, so the database's error is about a
    // query that holds the text. A renamed table fails before the text is sent.
    await asOwner(
      query,
      "alter table prompts add constraint no_new_versions check (version < 3)",
    );
    try {
      await createVersion({}, form({ note: "Adds a rule.", text }));
    } finally {
      await asOwner(
        query,
        "alter table prompts drop constraint no_new_versions",
      );
    }

    expect(error).toHaveBeenCalledOnce();
    // inspect, unlike JSON.stringify, also reads an Error's message and cause.
    expect(inspect(error.mock.calls, { depth: null })).not.toContain(text);
    error.mockRestore();
  });

  test("adds nothing on production", async () => {
    env.current = "production";
    const state = await createVersion({}, form({ note: "New.", text: "New." }));

    expect(state.error).toBe("Prompts are read-only on production.");
    expect(await versions(query, SYSTEM)).toHaveLength(2);
  });
});
