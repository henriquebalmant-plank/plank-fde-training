import { beforeEach, describe, expect, test } from "vitest";

import {
  createUser,
  endSession,
  hasCredential,
  issueKey,
  listUsers,
  revokeKey,
  SESSION_COOKIE,
  signedIn,
  startSession,
  userOf,
  type User,
} from "./auth";
import { query } from "./db";
import { memoryDatabase } from "./fixtures/database";

let sam: User;

beforeEach(async () => {
  await query("delete from users");
  sam = await createUser(query, { name: " Sam ", role: "agent" });
});

const bearer = (key: string) => new Headers({ authorization: `Bearer ${key}` });
const cookie = (token: string) =>
  new Headers({ cookie: `theme=dark; ${SESSION_COOKIE}=${token}; a=b` });

async function start(key: string) {
  const session = await startSession(query, key);
  if (!session) throw new Error("no session");
  return session;
}

/** Everything the three tables hold, as text. */
async function stored(): Promise<string> {
  const rows = await Promise.all(
    ["users", "keys", "sessions"].map((table) =>
      query(`select * from ${table}`),
    ),
  );
  return JSON.stringify(rows);
}

test("keeps only hashes of a key and a session's token", async () => {
  const { key } = await issueKey(query, sam.id);
  const { token } = await start(key);

  const rows = await stored();
  expect(rows).not.toContain(key);
  expect(rows).not.toContain(token);
  expect(rows).toContain(`"last4":"${key.slice(-4)}"`);
  expect(key).toMatch(/^wbk_[\w-]{43}$/);
});

test("refuses a role that isn't one, and a blank name", async () => {
  for (const input of [
    { name: "Dana", role: "public" },
    { name: "Dana", role: "owner" },
    { name: "  ", role: "viewer" },
  ]) {
    await expect(createUser(query, input as never)).rejects.toThrow();
  }
  expect(await listUsers(query)).toHaveLength(1);
});

describe("userOf", () => {
  test("knows a key and a session, and trims the name", async () => {
    const { key } = await issueKey(query, sam.id);
    const { token } = await start(key);

    expect(sam).toMatchObject({ name: "Sam", role: "agent" });
    expect(await userOf(query, bearer(key))).toEqual(sam);
    expect(await userOf(query, cookie(token))).toEqual(sam);
  });

  test("refuses anything else", async () => {
    const { key } = await issueKey(query, sam.id);
    const { token } = await start(key);

    for (const headers of [
      new Headers(),
      bearer("made-up"),
      bearer(token),
      cookie("made-up"),
      cookie(key),
      new Headers({ authorization: key }),
      new Headers({ cookie: `not-${SESSION_COOKIE}=${token}` }),
    ]) {
      expect(await userOf(query, headers)).toBeUndefined();
    }
  });

  test("a bad key isn't helped by a good cookie", async () => {
    const { key } = await issueKey(query, sam.id);
    const headers = cookie((await start(key)).token);
    headers.set("authorization", "Bearer made-up");

    expect(await userOf(query, headers)).toBeUndefined();
  });
});

test("a second key works before the first is revoked, and after", async () => {
  const first = await issueKey(query, sam.id);
  const second = await issueKey(query, sam.id);
  expect(await userOf(query, bearer(first.key))).toEqual(sam);
  expect(await userOf(query, bearer(second.key))).toEqual(sam);

  expect(await revokeKey(query, first.id)).toBe(true);

  expect(await userOf(query, bearer(first.key))).toBeUndefined();
  expect(await userOf(query, bearer(second.key))).toEqual(sam);
  expect(await revokeKey(query, first.id)).toBe(false);
});

test("revoking a key ends its sessions and no others", async () => {
  const first = await issueKey(query, sam.id);
  const second = await issueKey(query, sam.id);
  const ended = await start(first.key);
  const kept = await start(second.key);

  await revokeKey(query, first.id);

  expect(await userOf(query, cookie(ended.token))).toBeUndefined();
  expect(await userOf(query, cookie(kept.token))).toEqual(sam);
  expect(await startSession(query, first.key)).toBeUndefined();
});

test("a revoked key's session fails even if its row is still there", async () => {
  const { id, key } = await issueKey(query, sam.id);
  const { token } = await start(key);

  await query("update keys set revoked_at = now() where id = $1", [id]);

  expect(await userOf(query, cookie(token))).toBeUndefined();
});

test("a session lasts 7 days, and then ends", async () => {
  const { key } = await issueKey(query, sam.id);
  const { token, expiresAt } = await start(key);

  const days = (expiresAt.getTime() - Date.now()) / 86_400_000;
  expect(days).toBeCloseTo(7, 2);
  expect(await signedIn(query, cookie(token))).toEqual({
    user: sam,
    expiresAt,
  });

  await query("update sessions set expires_at = now()");
  expect(await userOf(query, cookie(token))).toBeUndefined();
  // The key itself still works.
  expect(await userOf(query, bearer(key))).toEqual(sam);
});

test("signing out ends one session", async () => {
  const { key } = await issueKey(query, sam.id);
  const [here, there] = [await start(key), await start(key)];

  await endSession(query, here.token);

  expect(await userOf(query, cookie(here.token))).toBeUndefined();
  expect(await userOf(query, cookie(there.token))).toEqual(sam);
});

test("lists the keys that work, with their last use", async () => {
  const first = await issueKey(query, sam.id);
  const second = await issueKey(query, sam.id);
  const third = await issueKey(query, sam.id);
  await revokeKey(query, first.id);
  // Used through a session, which counts too.
  await userOf(query, cookie((await start(second.key)).token));

  const [{ keys, ...user }] = await listUsers(query);

  expect(user).toEqual(sam);
  expect(keys).toHaveLength(2);
  expect(keys).toContainEqual({
    id: second.id,
    last4: second.key.slice(-4),
    lastUsedAt: expect.any(Date),
  });
  expect(keys).toContainEqual({
    id: third.id,
    last4: third.key.slice(-4),
    lastUsedAt: null,
  });
});

test("writes the last use once a minute at most", async () => {
  const { key } = await issueKey(query, sam.id);
  const lastUse = async () => (await listUsers(query))[0].keys[0].lastUsedAt;

  await userOf(query, bearer(key));
  const first = await lastUse();
  await userOf(query, bearer(key));
  expect(await lastUse()).toEqual(first);

  await query("update keys set last_used_at = now() - interval '2 minutes'");
  await userOf(query, bearer(key));
  expect((await lastUse())?.getTime()).toBeGreaterThanOrEqual(
    first?.getTime() ?? Infinity,
  );
});

test("signing in works as the app's own role, and for one tenant only", async () => {
  const db = await memoryDatabase("acme");
  for (const run of [db, query]) {
    expect(await run("select current_user as role")).toEqual([
      { role: "workbot_app" },
    ]);
  }
  const user = await createUser(db, { name: "Sam", role: "viewer" });
  const { id, key } = await issueKey(db, user.id);
  const session = await startSession(db, key);
  const token = session?.token ?? "";
  expect(await userOf(db, bearer(key))).toEqual(user);
  expect(await userOf(db, cookie(token))).toEqual(user);

  await db("select set_config('app.tenant', 'globex', false)");
  expect(await userOf(db, bearer(key))).toBeUndefined();
  expect(await userOf(db, cookie(token))).toBeUndefined();
  expect(await startSession(db, key)).toBeUndefined();
  expect(await listUsers(db)).toEqual([]);
  expect(await revokeKey(db, id)).toBe(false);
  await expect(issueKey(db, user.id)).rejects.toThrow("no such user");
});

test("hasCredential sees a cookie or a bearer key, not whether it works", () => {
  expect(hasCredential(cookie("made-up"))).toBe(true);
  expect(hasCredential(bearer("made-up"))).toBe(true);
  expect(hasCredential(new Headers())).toBe(false);
  expect(hasCredential(cookie(""))).toBe(false);
  expect(hasCredential(new Headers({ authorization: "Basic abc" }))).toBe(
    false,
  );
});
