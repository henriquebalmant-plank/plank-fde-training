// Who the running code acts for. A request sets it once, and every check below
// reads it, so nothing the model writes can change it. This file imports
// neither `server-only` nor `@/lib/config` and uses relative imports, because
// the terminal scripts (cli/) load it as plain Node.
import { AsyncLocalStorage } from "node:async_hooks";

import type { Actor } from "./roles";

const actors = new AsyncLocalStorage<Actor>();

/**
 * Runs fn as this actor, promises included. An actor inside another replaces
 * it whole. Work that starts outside fn, such as a later step of a streamed
 * reply, doesn't have it: pass the actor along and call this again there.
 */
export function withActor<T>(actor: Actor, fn: () => T): T {
  return actors.run(actor, fn);
}

/** The actor, or the public when nobody set one, so a gap refuses access. */
export function currentActor(): Actor {
  return actors.getStore() ?? { role: "public" };
}

/**
 * Runs fn as an admin. Only for code that no request reaches: the terminal
 * scripts, whose user holds the database's password, and the workflows.
 */
export function asOperator<T>(fn: () => T): T {
  return withActor({ role: "admin" }, fn);
}
