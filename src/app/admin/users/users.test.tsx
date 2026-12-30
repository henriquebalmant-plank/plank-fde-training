import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, test, vi } from "vitest";

import { listUsers, userOf } from "@/lib/auth";
import { query } from "@/lib/db";
import { renderPage, signInAs } from "@/lib/fixtures/signed-in";

import { addUser, newKey, revoke } from "./actions";
import { NewKey } from "./new-key";
import UsersPage from "./page";
import { ConfirmRevoke } from "./revoke-key";
import { UsersList } from "./users-panel";

vi.mock("next/headers", async () => {
  const fixture = await import("@/lib/fixtures/signed-in");
  return fixture.nextHeaders;
});
// refresh only works inside a real Server Action.
vi.mock("next/cache", async (original) => ({
  ...(await original<typeof import("next/cache")>()),
  refresh: vi.fn(),
}));

function form(fields: Record<string, string>): FormData {
  const data = new FormData();
  for (const [name, value] of Object.entries(fields)) data.set(name, value);
  return data;
}

const caller = (key = "") =>
  userOf(query, new Headers({ authorization: `Bearer ${key}` }));

const find = async (name: string) => {
  const user = (await listUsers(query)).find((user) => user.name === name);
  if (!user) throw new Error(`no ${name}`);
  return user;
};

beforeEach(async () => {
  await query("delete from users");
  await signInAs("admin");
});

describe("the actions", () => {
  test("add someone with a key that works", async () => {
    const state = await addUser({}, form({ name: "Dana", role: "Agent" }));

    expect(state.issued?.name).toBe("Dana");
    expect(await caller(state.issued?.key)).toMatchObject({
      name: "Dana",
      role: "agent",
    });
  });

  test("give back what was typed when a field is wrong", async () => {
    const values = { name: " ", role: "Owner" };
    const state = await addUser({}, form(values));

    expect(state).toEqual({
      errors: { name: ["Enter the name."], role: ["Choose the role."] },
      values,
    });
    expect(await listUsers(query)).toHaveLength(1);
  });

  test("give a second key, then revoke the first", async () => {
    const first = (await addUser({}, form({ name: "Dana", role: "Viewer" })))
      .issued;
    const { id } = await find("Dana");
    const second = (await newKey({}, form({ user: id }))).issued;
    expect(await caller(first?.key)).toBeDefined();
    expect(await caller(second?.key)).toBeDefined();

    await revoke(first?.id ?? "");

    expect(await caller(first?.key)).toBeUndefined();
    expect(await caller(second?.key)).toBeDefined();
  });

  test("do nothing for ids that aren't there", async () => {
    expect(await newKey({}, form({ user: "nobody" }))).toEqual({});
    expect(await newKey({}, new FormData())).toEqual({});
    await revoke("not-an-id");
    await revoke(crypto.randomUUID());
    expect((await listUsers(query)).flatMap(({ keys }) => keys)).toHaveLength(
      1,
    );
  });
});

test("the page lists people and their keys, never a whole key", async () => {
  const added = await addUser({}, form({ name: "Dana", role: "Viewer" }));
  const key = added.issued?.key ?? "";

  const { html } = await renderPage(<UsersPage />);

  expect(html).toContain("Dana");
  expect(html).toContain(`…<!-- -->${key.slice(-4)}`);
  expect(html).toContain("Never used");
  expect(html).toMatch(/Used \d+ \w+, \d\d:\d\d UTC/);
  expect(html).not.toContain(key);
});

test("each button says whose key it is about", () => {
  const html = renderToStaticMarkup(
    <UsersList
      users={[
        {
          id: "1",
          name: "Dana",
          role: "Viewer",
          keys: [{ id: "2", last4: "7q2m", used: "Never used" }],
        },
        { id: "3", name: "Sam", role: "Agent", keys: [] },
      ]}
      newKey={() => {}}
    />,
  );
  expect(html).toContain('aria-label="New key for Dana"');
  expect(html).toContain('aria-label="Revoke Dana’s key ending in 7q2m"');
  expect(html).toContain("No key, so no way in");
});

test("a revocation says what it does before it happens", () => {
  const html = renderToStaticMarkup(
    <ConfirmRevoke
      id="2"
      last4="7q2m"
      used="Never used"
      name="Dana"
      onKeep={() => {}}
    />,
  );
  expect(html).toContain('aria-label="Revoke the key ending in 7q2m"');
  expect(html).toContain("is signed out wherever this key was used.");
  expect(html).toContain("Revoke key</button>");
  expect(html).toContain("Keep it</button>");
});

test("a new key can be read and copied, once", () => {
  const html = renderToStaticMarkup(
    <NewKey assistant="WorkBot" name="Dana" value="wbk_x" onDone={() => {}} />,
  );
  expect(html).toContain("New key for Dana");
  expect(html).toContain("can’t show it again");
  expect(html).toMatch(/<input[^>]*readOnly=""[^>]*value="wbk_x"/);
});
