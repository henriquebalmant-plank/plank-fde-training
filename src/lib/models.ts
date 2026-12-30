import "server-only";

import { config } from "@/lib/config";
import { settingsWith } from "@/lib/customer";
import { query } from "@/lib/db";
import * as routing from "@/lib/routing";

const { routes } = settingsWith(config.routes);

/**
 * The app's model for a task (src/lib/routing.ts), with the customer's routes
 * and the keys, ROUTES and OUTAGE from config. Every call is recorded
 * (src/lib/tracing.ts); withTrace around it says who it is for.
 */
export function modelFor(task: routing.Task): routing.ConcreteModel {
  return routing.modelFor(task, {
    keys: { anthropic: config.anthropicApiKey, openai: config.openaiApiKey },
    db: query,
    routes,
    outage: config.outage,
  });
}
