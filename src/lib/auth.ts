// Who is calling: users, the keys they sign in with and the sessions of signed-in
// browsers. A person exchanges a key for a session cookie on /sign-in, and a
// program sends its key as a bearer token. The database holds SHA-256 hashes
// only, which is enough for random values this long: nobody can guess their way
// back from one. This file imports neither `server-only` nor `@/lib/config` and
// uses relative imports, because cli/users.ts loads it as plain Node.
import { createHash, randomBytes } from "node:crypto";

import { z } from "zod";

import { ROLES, type Role } from "./roles";
import type { Query } from "./tools";

/** The roles that a person can have. Nobody signed in is "public". */
export const USER_ROLES = ROLES.filter((role) => role !== "public");
export type UserRole = Exclude<Role, "public">;

export type User = { id: string; name: string; role: UserRole };

export type UserKey = { id: string; last4: string; lastUsedAt: Date | null };

/** Cookie that holds the session's token. */
export const SESSION_COOKIE = "session";

/** How long a browser stays signed in. */
export const SESSION_DAYS = 7;

export const NewUserSchema = z.object({
  name: z
    .string("Enter the name.")
    .trim()
    .min(1, "Enter the name.")
    .max(100, "Use 100 characters or fewer.")
    // Postgres refuses NUL, and a name is one line.
    .regex(/^\P{Cc}*$/u, "Use one line of plain text."),
  role: z.enum(USER_ROLES, "Choose the role."),
});

const UserSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  role: z.enum(USER_ROLES),
});

const hash = (secret: string) =>
  createHash("sha256").update(secret).digest("hex");

const random = () => randomBytes(32).toString("base64url");

export async function createUser(
  db: Query,
  input: { name: string; role: UserRole },
): Promise<User> {
  const { name, role } = NewUserSchema.parse(input);
  const [row] = await db(
    `insert into users (name, role) values ($1, $2) returning id, name, role`,
    [name, role],
  );
  return UserSchema.parse(row);
}

/**
 * Gives the user one more key; the others keep working. The key is only ever
 * in this answer. Throws for a user that doesn't exist.
 */
export async function issueKey(
  db: Query,
  userId: string,
): Promise<{ id: string; key: string }> {
  // The prefix lets a person, or a secret scanner, see what it is.
  const key = `wbk_${random()}`;
  const [row] = await db<{ id: string }>(
    // Through users, so that the row security there holds for the user too: a
    // foreign key alone would accept another tenant's.
    `insert into keys (user_id, hash, last4)
     select id, $2, $3 from users where id = $1 returning id`,
    [userId, hash(key), key.slice(-4)],
  );
  if (!row) throw new Error("There is no such user.");
  return { id: row.id, key };
}

/**
 * Stops the key and ends every session that came from it. False when there is
 * no such key, or it was revoked before.
 */
export async function revokeKey(db: Query, keyId: string): Promise<boolean> {
  const rows = await db(
    `with revoked as (
       update keys set revoked_at = now()
       where id = $1 and revoked_at is null returning id
     ), ended as (
       delete from sessions where key_id in (select id from revoked)
     )
     select id from revoked`,
    [keyId],
  );
  return rows.length > 0;
}

/** Every user with the keys that work, oldest user first, newest key first. */
export async function listUsers(
  db: Query,
): Promise<(User & { keys: UserKey[] })[]> {
  const [users, keys] = await Promise.all([
    db(`select id, name, role from users order by created_at, id`),
    db<{ userId: string } & UserKey>(
      `select id, user_id as "userId", last4, last_used_at as "lastUsedAt"
       from keys where revoked_at is null order by created_at desc, id`,
    ),
  ]);
  return users.map((row) => {
    const user = UserSchema.parse(row);
    return {
      ...user,
      keys: keys
        .filter(({ userId }) => userId === user.id)
        .map(({ id, last4, lastUsedAt }) => ({ id, last4, lastUsedAt })),
    };
  });
}

/** Signs a browser in with a key. Undefined when the key doesn't work. */
export async function startSession(
  db: Query,
  key: string,
): Promise<{ token: string; expiresAt: Date } | undefined> {
  const token = random();
  const [row] = await db<{ expiresAt: Date }>(
    `insert into sessions (hash, key_id, expires_at)
     select $1, id, now() + make_interval(days => $3::int)
     from keys where hash = $2 and revoked_at is null
     returning expires_at as "expiresAt"`,
    [hash(token), hash(key), SESSION_DAYS],
  );
  return row && { token, expiresAt: row.expiresAt };
}

/** Signs one browser out. */
export async function endSession(db: Query, token: string): Promise<void> {
  await db(`delete from sessions where hash = $1`, [hash(token)]);
}

export type SignedIn = {
  user: User;
  /** When the session ends. A key sent as a bearer token has no end. */
  expiresAt?: Date;
};

/**
 * Who sent these headers. A bearer key, when there is one, decides alone: the
 * cookie isn't tried after it. Asks the database nothing without either.
 */
export async function signedIn(
  db: Query,
  headers: Headers,
): Promise<SignedIn | undefined> {
  const authorization = headers.get("authorization");
  const secret =
    authorization === null
      ? cookieOf(headers, SESSION_COOKIE)
      : /^bearer +(\S+)$/i.exec(authorization)?.[1];
  if (!secret) return undefined;

  const found =
    authorization === null
      ? `select key_id, expires_at from sessions
         where hash = $1 and expires_at > now()`
      : `select id as key_id, null::timestamptz as expires_at from keys
         where hash = $1`;
  // The key's last use is written once a minute at most, not on every request.
  const [row] = await db(
    `with found as (${found}), caller as (
       select found.expires_at, keys.id as key_id,
         users.id, users.name, users.role
       from found
       join keys on keys.id = found.key_id and keys.revoked_at is null
       join users on users.id = keys.user_id
     ), used as (
       update keys set last_used_at = now()
       where id = (select key_id from caller)
         and (last_used_at is null
           or last_used_at < now() - interval '1 minute')
     )
     select id, name, role, expires_at as "expiresAt" from caller`,
    [hash(secret)],
  );
  if (!row) return undefined;
  const expiresAt = row.expiresAt as Date | null;
  return { user: UserSchema.parse(row), expiresAt: expiresAt ?? undefined };
}

/** The user behind a session cookie or a bearer key. */
export async function userOf(
  db: Query,
  headers: Headers,
): Promise<User | undefined> {
  return (await signedIn(db, headers))?.user;
}

/**
 * Whether there is anything to check: Proxy asks this. It says nothing about
 * whether the cookie or the key works.
 */
export function hasCredential(headers: Headers): boolean {
  return (
    /^bearer +\S/i.test(headers.get("authorization") ?? "") ||
    Boolean(cookieOf(headers, SESSION_COOKIE))
  );
}

function cookieOf(headers: Headers, name: string): string | undefined {
  return (headers.get("cookie") ?? "")
    .split(";")
    .map((pair) => pair.trim())
    .find((pair) => pair.startsWith(`${name}=`))
    ?.slice(name.length + 1);
}
