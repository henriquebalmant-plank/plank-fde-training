// Which model does which job. Every AI SDK call names a task, and the resolved
// settings (settings.ts) give its routes. A route is a provider and a size; the
// model ids and prices behind the sizes are in providers.ts.
//
// This file imports neither `server-only` nor `@/lib/config` and uses relative
// imports, because the terminal scripts (cli/) load it as plain Node and
// config.ts reads ROUTES with it. The app takes its models from models.ts, the
// scripts from cli/models.ts.
import { createAnthropic } from "@ai-sdk/anthropic";
import { createOpenAI } from "@ai-sdk/openai";
import type { LanguageModel } from "ai";

import { chain, outage } from "./fallback";
import { SIZED_MODELS } from "./providers";
import {
  allRoutes,
  TASKS,
  type FirstRoutes,
  type ProviderName,
  type Route,
  type Settings,
  type Size,
  type Task,
} from "./settings";
import type { Query } from "./tools";
import { traced } from "./tracing";

export { allRoutes, TASKS };
export type { ProviderName, Route, Size, Task };

/**
 * The overrides in ROUTES, such as "chat=anthropic/large,judge=openai/small".
 * Unset or empty is none. A pair that names no task or no route throws, so a
 * typo never runs on the default model.
 */
export function parseRoutes(value: string | undefined): FirstRoutes {
  const overrides: FirstRoutes = {};
  if (value === undefined || value.trim() === "") return overrides;
  for (const pair of value.split(",")) {
    const [name, target, ...rest] = pair.split("=").map((part) => part.trim());
    const task = TASKS.find((known) => known === name);
    const route = allRoutes.find((known) => known === target);
    if (!task || !route || rest.length > 0) {
      throw new Error(
        `Invalid ROUTES pair "${pair.trim()}": expected task=provider/size. Tasks: ${TASKS.join(", ")}. Routes: ${allRoutes.join(", ")}.`,
      );
    }
    overrides[task] = route;
  }
  return overrides;
}

export type ModelOptions = {
  /** A call to a provider without its key fails when it is sent. */
  keys: { anthropic?: string; openai?: string };
  /** Traces each call; without it, calls aren't traced. */
  db?: Query;
  /** A provider or a model id whose calls all fail, to rehearse an outage. */
  outage?: string;
};

export type ConcreteModel = Exclude<LanguageModel, string>;

/** One provider's model by its id, recording its calls in options.db. */
export function aiModel(
  provider: ProviderName,
  id: string,
  { keys, db, outage: down }: ModelOptions,
): ConcreteModel {
  const model =
    provider === "openai"
      ? createOpenAI({ apiKey: keys.openai })(id)
      : createAnthropic({ apiKey: keys.anthropic })(id);
  // Traced on the outside, so a rehearsed failure is recorded like a real one.
  const reachable = outage(model, provider, down);
  return db ? traced(reachable, db) : reachable;
}

/** A route's two halves. */
export function parts(route: Route): [ProviderName, Size] {
  return route.split("/") as [ProviderName, Size];
}

/** The route's model, without a fallback. */
export function modelOf(route: Route, options: ModelOptions): ConcreteModel {
  const [provider, size] = parts(route);
  return aiModel(provider, SIZED_MODELS[provider][size], options);
}

/**
 * The model that does this task: the one on its first route, with the others
 * behind it for when it can't be reached. Each attempt is a trace of its own.
 */
export function modelFor(
  task: Task,
  { routes, ...options }: ModelOptions & { routes: Settings["routes"] },
): ConcreteModel {
  return chain(routes[task].map((route) => modelOf(route, options)));
}
