// The scripts' models. src/lib/models.ts can't load here: it imports
// server-only and config.ts, which only work inside Next.js. So this reads
// ANTHROPIC_API_KEY, OPENAI_API_KEY, ROUTES and OUTAGE itself, and puts ROUTES
// over the customer's settings.
import { settingsWith } from "../src/lib/customer";
import {
  modelFor as routedModel,
  parseRoutes,
  parts,
  type ConcreteModel,
  type ModelOptions,
  type Task,
} from "../src/lib/routing";
import type { Settings } from "../src/lib/settings";
import type { Query } from "../src/lib/tools";

/**
 * The keys, ROUTES and OUTAGE of this machine. With `db`, calls are traced:
 * pass it only from a script that opens the database anyway, because the
 * embedded one allows a single process and `pnpm dev` may hold it.
 */
export function settings(
  db?: Query,
): ModelOptions & { routes: Settings["routes"] } {
  return {
    // An empty value, such as a bare NAME= line, counts as unset.
    keys: {
      anthropic: process.env.ANTHROPIC_API_KEY || undefined,
      openai: process.env.OPENAI_API_KEY || undefined,
    },
    db,
    routes: settingsWith(parseRoutes(process.env.ROUTES)).routes,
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
  const [provider] = parts(own.routes[task][0]);
  if (!own.keys[provider]) {
    throw new Error(`Add ${KEY_NAMES[provider]} to .env.local.`);
  }
  return routedModel(task, own);
}
