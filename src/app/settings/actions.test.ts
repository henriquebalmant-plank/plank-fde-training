import { beforeEach, describe, expect, test, vi } from "vitest";

import { query } from "@/lib/db";
import { asOwner } from "@/lib/fixtures/database";
import { signInAs, signOut } from "@/lib/fixtures/signed-in";
import { listMemories, remember } from "@/lib/memory";
import { ownerOf } from "@/lib/visitor";

import { forgetEverything, forgetMemory } from "./actions";

// Keep the rest of next/cache (memory.ts uses io) and mock only refresh.
const { refresh, cookie } = vi.hoisted(() => ({
  refresh: vi.fn(),
  cookie: { value: undefined as string | undefined },
}));
vi.mock("next/cache", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/cache")>()),
  refresh,
}));
vi.mock("next/headers", async () => ({
  headers: (await import("@/lib/fixtures/signed-in")).nextHeaders.headers,
  cookies: async () => ({
    get: () => (cookie.value === undefined ? undefined : cookie),
  }),
}));

const ME = "0b6c2f4e-5d1a-4c8e-9f3b-7a2d6e1c4b58";
const OTHER = "3f2b8a3e-6a2f-4c1e-9b7d-2f5c8e1a4d6b";

async function texts(visitor: string): Promise<string[]> {
  return (await listMemories(visitor)).map(({ text }) => text).sort();
}

async function idOf(visitor: string, text: string): Promise<string> {
  const memory = (await listMemories(visitor)).find((m) => m.text === text);
  if (!memory) throw new Error("setup failed");
  return memory.id;
}

beforeEach(async () => {
  signOut();
  await query("delete from memories");
  await remember(ME, [
    { kind: "preference", text: "Likes short answers." },
    { kind: "entity", text: "Works in Operations." },
  ]);
  await remember(OTHER, [{ kind: "case", text: "Is changing courier." }]);
  cookie.value = ME;
  refresh.mockClear();
});

describe("signed in", () => {
  test("forgets the user's facts, not the browser's", async () => {
    const mine = ownerOf(await signInAs("viewer"), ME)!;
    await remember(mine, [{ kind: "entity", text: "Works in Finance." }]);

    // The browser's fact isn't the user's to forget.
    await forgetMemory(await idOf(ME, "Likes short answers."));
    expect(await forgetEverything()).toEqual({ failed: false });

    expect(await texts(mine)).toEqual([]);
    expect(await texts(ME)).toHaveLength(2);
  });

  test("a cookie that holds a user's id doesn't open that user's facts", async () => {
    const user = await signInAs("viewer");
    const mine = ownerOf(user, undefined)!;
    await remember(mine, [{ kind: "entity", text: "Works in Finance." }]);
    signOut();
    cookie.value = user.id;

    await forgetMemory(await idOf(mine, "Works in Finance."));
    await forgetEverything();

    expect(await texts(mine)).toEqual(["Works in Finance."]);
  });

  test("forgets nothing when the user can't be read", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    await signInAs("viewer");
    await asOwner(query, "alter table keys rename to keys_away");
    try {
      expect(await forgetEverything()).toEqual({ failed: true });
    } finally {
      await asOwner(query, "alter table keys_away rename to keys");
    }

    expect(await texts(ME)).toHaveLength(2);
    expect(refresh).not.toHaveBeenCalled();
    error.mockRestore();
  });
});

describe("forgetMemory", () => {
  test("forgets only that fact and refreshes the page", async () => {
    const id = await idOf(ME, "Likes short answers.");

    expect(await forgetMemory(id)).toEqual({ failed: false });

    expect(await texts(ME)).toEqual(["Works in Operations."]);
    expect(await texts(OTHER)).toHaveLength(1);
    expect(refresh).toHaveBeenCalledOnce();
  });

  test("can't forget another visitor's fact", async () => {
    await forgetMemory(await idOf(OTHER, "Is changing courier."));

    expect(await texts(OTHER)).toEqual(["Is changing courier."]);
    expect(await texts(ME)).toHaveLength(2);
  });

  test("changes nothing for an id that isn't a UUID", async () => {
    expect(await forgetMemory("' or true --")).toEqual({ failed: true });

    expect(await texts(ME)).toHaveLength(2);
    expect(refresh).not.toHaveBeenCalled();
  });
});

describe("forgetEverything", () => {
  test("forgets all of the visitor's facts and nobody else's", async () => {
    expect(await forgetEverything()).toEqual({ failed: false });

    expect(await texts(ME)).toEqual([]);
    expect(await texts(OTHER)).toHaveLength(1);
    expect(refresh).toHaveBeenCalledOnce();
  });
});

test.each([
  ["missing", undefined],
  ["not a UUID", "someone"],
])("changes nothing when the cookie is %s", async (_case, value) => {
  const id = await idOf(ME, "Likes short answers.");
  cookie.value = value;

  expect(await forgetMemory(id)).toEqual({ failed: true });
  expect(await forgetEverything()).toEqual({ failed: true });

  expect(await texts(ME)).toHaveLength(2);
  expect(await texts(OTHER)).toHaveLength(1);
  expect(refresh).not.toHaveBeenCalled();
});

test("reports a database failure without logging the visitor or the fact", async () => {
  const error = vi.spyOn(console, "error").mockImplementation(() => {});
  const id = await idOf(ME, "Likes short answers.");
  await asOwner(query, "alter table memories rename to memories_away");
  try {
    expect(await forgetMemory(id)).toEqual({ failed: true });
  } finally {
    await asOwner(query, "alter table memories_away rename to memories");
  }

  expect(refresh).not.toHaveBeenCalled();
  expect(error).toHaveBeenCalledOnce();
  const logged = JSON.stringify(error.mock.calls);
  expect(logged).not.toContain(ME);
  expect(logged).not.toContain("short answers");
  error.mockRestore();
});
