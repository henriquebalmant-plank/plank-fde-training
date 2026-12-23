// The scripts' models. src/lib/models.ts can't load here: it imports
// server-only and config.ts, which only work inside Next.js. So this reads
// ANTHROPIC_API_KEY, OPENAI_API_KEY, ROUTES and OUTAGE itself.
import {
  modelFor as routedModel,
  parseRoutes,
  parts,
  routesFor,
  type ConcreteModel,
  type Settings,
  type Task,
} from "../src/lib/routing";
import type { Query } from "../src/lib/tools";

/**
 * The keys, ROUTES and OUTAGE of this machine. With `db`, calls are traced:
 * pass it only from a script that opens the database anyway, because the
 * embedded one allows a single process and `pnpm dev` may hold it.
 */
export function settings(db?: Query): Settings {
  return {
    // An empty value, such as a bare NAME= line, counts as unset.
    keys: {
      anthropic: process.env.ANTHROPIC_API_KEY || undefined,
      openai: process.env.OPENAI_API_KEY || undefined,
    },
    db,
    overrides: parseRoutes(process.env.ROUTES),
    outage: process.env.OUTAGE || undefined,
  };
}

const KEY_NAMES = {
  anthropic: "ANTHROPIC_API_KEY",
  openai: "OPENAI_API_KEY",
} as const;

/** The task's model. Without its provider's key it throws before any work. */
export function modelFor(task: Task, db?: Query): ConcreteModel {
  const own = settings(db);
  const [provider] = parts(routesFor(task, own.overrides)[0]);
  if (!own.keys[provider]) {
    throw new Error(`Add ${KEY_NAMES[provider]} to .env.local.`);
  }
  return routedModel(task, own);
}
