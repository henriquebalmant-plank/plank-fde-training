// Manages who can sign in, from the terminal. The first admin is made here,
// because /admin/users needs one. Run it with `pnpm users <command>`, which is:
//   node --env-file-if-exists=.env.local --import tsx cli/users.ts
//
// It runs as plain Node, outside Next.js, and reads DATABASE_URL through
// cli/db.ts. With DATABASE_URL unset, stop `pnpm dev` first. Whoever holds the
// database's password can already do all of this, so it asks for no key.
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";

import {
  createUser,
  issueKey,
  listUsers,
  NewUserSchema,
  revokeKey,
} from "../src/lib/auth";
import type { Query } from "../src/lib/tools";
import { query } from "./db";

const USAGE = `Usage:
  pnpm users add <name> --role viewer|agent|admin   add someone, with a first key
  pnpm users list                                   everyone, with their keys
  pnpm users issue <name or id>                     one more key for someone
  pnpm users revoke <last 4 characters or id>       stop a key`;

const shown = (name: string, key: string) =>
  `New key for ${name}. It isn't shown again:\n${key}`;

/** Runs one command and returns what to print. */
export async function run(db: Query, args: string[]): Promise<string> {
  const { values, positionals } = parseArgs({
    args,
    allowPositionals: true,
    options: { role: { type: "string" } },
  });
  const [command, target, ...rest] = positionals;
  if (rest.length > 0) throw new Error(USAGE);

  if (command === "list" && target === undefined) {
    const users = await listUsers(db);
    if (users.length === 0) return "Nobody yet.";
    return users
      .map(({ id, name, role, keys }) =>
        [
          `${name}, ${role} (${id})`,
          ...keys.map(
            (key) =>
              `  …${key.last4}  ${key.lastUsedAt ? `used ${key.lastUsedAt.toISOString()}` : "never used"}  (${key.id})`,
          ),
        ].join("\n"),
      )
      .join("\n");
  }
  if (target === undefined) throw new Error(USAGE);

  if (command === "add") {
    const parsed = NewUserSchema.safeParse({ name: target, role: values.role });
    if (!parsed.success) {
      throw new Error(`${parsed.error.issues[0].message}\n${USAGE}`);
    }
    const user = await createUser(db, parsed.data);
    return shown(user.name, (await issueKey(db, user.id)).key);
  }
  if (command === "issue") {
    const user = only(
      (await listUsers(db)).filter(
        ({ id, name }) => id === target || name === target,
      ),
      `user "${target}"`,
    );
    return shown(user.name, (await issueKey(db, user.id)).key);
  }
  if (command === "revoke") {
    const keys = (await listUsers(db)).flatMap(({ name, keys }) =>
      keys.map((key) => ({ ...key, name })),
    );
    const key = only(
      keys.filter(({ id, last4 }) => id === target || last4 === target),
      `key "${target}"`,
    );
    await revokeKey(db, key.id);
    return `Revoked ${key.name}'s key …${key.last4}, and signed out every browser that used it.`;
  }
  throw new Error(USAGE);
}

/** The one match. Two people can share a name, so more than one is an error. */
function only<T>(matches: T[], what: string): T {
  if (matches.length === 0) throw new Error(`There is no ${what}.`);
  if (matches.length > 1) {
    throw new Error(
      `There is more than one ${what}. Use the id from the list.`,
    );
  }
  return matches[0];
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  run(query, process.argv.slice(2))
    .then((text) => console.log(text))
    .catch((error: unknown) => {
      console.error(
        `Error: ${error instanceof Error ? error.message : String(error)}`,
      );
      process.exitCode = 1;
    })
    .finally(() => query.close());
}
