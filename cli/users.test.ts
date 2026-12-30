import { beforeEach, expect, test } from "vitest";

import { listUsers, userOf } from "../src/lib/auth";
import { query } from "../src/lib/db";
import { run } from "./users";

const users = (...args: string[]) => run(query, args);
const keyIn = (text: string) => text.split("\n").at(-1) ?? "";
const caller = (key: string) =>
  userOf(query, new Headers({ authorization: `Bearer ${key}` }));

beforeEach(async () => {
  await query("delete from users");
});

test("adds the first admin with a key that works", async () => {
  expect(await users("list")).toBe("Nobody yet.");

  const added = await users("add", "Dana Reyes", "--role", "admin");

  expect(await caller(keyIn(added))).toMatchObject({
    name: "Dana Reyes",
    role: "admin",
  });
  const list = await users("list");
  expect(list).toContain("Dana Reyes, admin");
  expect(list).toContain(`…${keyIn(added).slice(-4)}`);
  expect(list).not.toContain(keyIn(added));
});

test("rotates a key: a new one first, then the old one goes", async () => {
  const old = keyIn(await users("add", "Dana Reyes", "--role", "agent"));
  const fresh = keyIn(await users("issue", "Dana Reyes"));
  expect(await caller(old)).toBeDefined();
  expect(await caller(fresh)).toBeDefined();

  expect(await users("revoke", old.slice(-4))).toContain("Revoked Dana Reyes");

  expect(await caller(old)).toBeUndefined();
  expect(await caller(fresh)).toBeDefined();
});

test("asks for the id when a name fits two people", async () => {
  await users("add", "Sam", "--role", "viewer");
  await users("add", "Sam", "--role", "agent");
  await expect(users("issue", "Sam")).rejects.toThrow("more than one");

  const [{ id }] = await listUsers(query);
  expect(await users("issue", id)).toContain("New key for Sam");
});

test.each([
  [["add", "Sam"], "Choose the role."],
  [["add", "Sam", "--role", "owner"], "Choose the role."],
  [["add"], "Usage:"],
  [["issue", "Nobody"], 'There is no user "Nobody".'],
  [["revoke", "abcd"], 'There is no key "abcd".'],
  [["remove", "Sam"], "Usage:"],
  [[], "Usage:"],
])("refuses %j", async (args, message) => {
  await expect(users(...args)).rejects.toThrow(message);
  expect(await listUsers(query)).toEqual([]);
});
