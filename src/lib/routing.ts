// Which model does which job. Every AI SDK call names a task, and the table
// below picks its models. A route is a provider and a size; the model ids and
// prices behind the sizes are in providers.ts.
//
// This file imports neither `server-only` nor `@/lib/config` and uses relative
// imports, because the terminal scripts (cli/) load it as plain Node and
// config.ts reads ROUTES with it. The app takes its models from models.ts, the
// scripts from cli/models.ts.
import { createAnthropic } from "@ai-sdk/anthropic";
import { createOpenAI } from "@ai-sdk/openai";
import type { LanguageModel } from "ai";

import { chain, outage } from "./fallback";
import { SIZED_MODELS, type Provider } from "./providers";
import type { Query } from "./tools";
import { traced } from "./tracing";

export const TASKS = [
  "chat",
  "generate",
  "research",
  "summarize",
  "extract",
  "triage",
  "read",
  "judge",
] as const;
export type Task = (typeof TASKS)[number];

export const SIZES = ["small", "large"] as const;
export type Size = (typeof SIZES)[number];

export type ProviderName = Provider["name"];
export type Route = `${ProviderName}/${Size}`;

const PROVIDER_NAMES = Object.keys(SIZED_MODELS) as ProviderName[];

/** Every provider in every size, to check a route that comes as text. */
export const allRoutes: readonly Route[] = PROVIDER_NAMES.flatMap((provider) =>
  SIZES.map((size): Route => `${provider}/${size}`),
);

/**
 * Each task's routes, in order: each is the fallback of the one before. The
 * judge has none.
 */
export const routes: Record<Task, readonly Route[]> = {
  // Answers a person in the web chat.
  chat: ["anthropic/small", "anthropic/large"],
  // Lays out a dashboard.
  generate: ["anthropic/large", "anthropic/small"],
  // Reads for an investigation and writes its report. One small agent scored
  // 0.92 and one large 0.71, by the course's figures: see docs/routing.md.
  research: ["anthropic/small", "anthropic/large"],
  // Shortens a long conversation.
  summarize: ["anthropic/small", "anthropic/large"],
  // Takes facts and records out of text and documents.
  extract: ["anthropic/small", "anthropic/large"],
  // Turns a message into a request with a team and a priority.
  triage: ["anthropic/small", "anthropic/large"],
  // Reads sections, web pages, screenshots and video frames.
  read: ["anthropic/small", "anthropic/large"],
  // Scores an answer in an eval. No fallback: the small model is the one under
  // test, and a model is kind to its own work.
  judge: ["anthropic/large"],
};

export type Overrides = Partial<Record<Task, Route>>;

/**
 * The overrides in ROUTES, such as "chat=anthropic/large,judge=openai/small".
 * Unset or empty is none. A pair that names no task or no route throws, so a
 * typo never runs on the default model.
 */
export function parseRoutes(value: string | undefined): Overrides {
  const overrides: Overrides = {};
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

/** The task's routes, with its override first and no route twice. */
export function routesFor(
  task: Task,
  overrides: Overrides = {},
): readonly Route[] {
  const first = overrides[task];
  if (!first) return routes[task];
  return [first, ...routes[task].filter((route) => route !== first)];
}

export type Settings = {
  /** A call to a provider without its key fails when it is sent. */
  keys: { anthropic?: string; openai?: string };
  /** Traces each call; without it, calls aren't traced. */
  db?: Query;
  overrides?: Overrides;
  /** A provider or a model id whose calls all fail, to rehearse an outage. */
  outage?: string;
};

export type ConcreteModel = Exclude<LanguageModel, string>;

/** One provider's model by its id, recording its calls in settings.db. */
export function aiModel(
  provider: ProviderName,
  id: string,
  { keys, db, outage: down }: Settings,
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
export function modelOf(route: Route, settings: Settings): ConcreteModel {
  const [provider, size] = parts(route);
  return aiModel(provider, SIZED_MODELS[provider][size], settings);
}

/**
 * The model that does this task: the one on its first route, with the others
 * behind it for when it can't be reached. Each attempt is a trace of its own.
 */
export function modelFor(task: Task, settings: Settings): ConcreteModel {
  return chain(
    routesFor(task, settings.overrides).map((route) =>
      modelOf(route, settings),
    ),
  );
}
