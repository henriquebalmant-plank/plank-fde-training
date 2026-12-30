// The settings that have a default and that a customer may change: which models
// do which job, how long a web page stays fresh, and how long old data stays.
// Three levels, each over the one before: content/defaults.json, `settings` in
// the customer's file, and the environment (ROUTES).
//
// This file knows no customer and imports no provider: customer.ts and the
// tools load it, and providers.ts loads the tools. The terminal scripts (cli/)
// load it as plain Node.
import { z } from "zod";

import type { Provider } from "./providers";

/**
 * The jobs a model does. Each reason is for the route in content/defaults.json;
 * the measurements are in docs/routing.md.
 */
export const TASKS = [
  // Answers a person in the web chat. Small: it scored as well as large.
  "chat",
  // Lays out a dashboard. Large, as the course says; not measured.
  "generate",
  // Reads for an investigation and writes its report. One small agent scored
  // 0.92 and one large 0.71, by the course's figures.
  "research",
  // Shortens a long conversation. Small, like extract, the nearest one measured.
  "summarize",
  // Takes facts and records out of text and documents. Small: both sizes read
  // every field right.
  "extract",
  // Turns a message into a request with a team and a priority. Small: it scored
  // within half a point of large.
  "triage",
  // Reads sections, web pages, screenshots and video frames. Small: it makes
  // the most calls per job.
  "read",
  // Scores an answer in an eval. Large and no fallback: the small model is the
  // one under test, and a model is kind to its own work.
  "judge",
] as const;
export type Task = (typeof TASKS)[number];

export const SIZES = ["small", "large"] as const;
export type Size = (typeof SIZES)[number];

export type ProviderName = Provider["name"];
export type Route = `${ProviderName}/${Size}`;

const PROVIDER_NAMES = Object.keys({
  anthropic: true,
  openai: true,
} satisfies Record<ProviderName, true>) as ProviderName[];

/** Every provider in every size, to check a route that comes as text. */
export const allRoutes: readonly Route[] = PROVIDER_NAMES.flatMap((provider) =>
  SIZES.map((size): Route => `${provider}/${size}`),
);

/** A task's routes, in order: each is the fallback of the one before. */
const TaskRoutes = z
  .array(
    z.enum(allRoutes, `This isn't a route. Routes: ${allRoutes.join(", ")}.`),
  )
  .min(1)
  .refine((list) => new Set(list).size === list.length, "A route is repeated.");

const taskRoutes = Object.fromEntries(
  TASKS.map((task) => [task, TaskRoutes]),
) as Record<Task, typeof TaskRoutes>;

const pageMaxAgeMinutes = z.number().positive();

const days = z.int().positive();
const retention = z.strictObject({
  /** Model calls, in "traces". */
  tracesDays: days,
  /** Reads of the cache and the log of the ticket sync. */
  measurementsDays: days,
  /** An uploaded file, from the end of its run. Its record stays. */
  documentsDays: days,
});

// Strict, so a misspelled task or setting fails instead of being dropped.
export const SettingsSchema = z.strictObject({
  routes: z.strictObject(taskRoutes),
  /** How long read_url's page is fresh. An older one is still used once. */
  pageMaxAgeMinutes,
  /** How long old data stays before the nightly job (src/lib/retention.ts). */
  retention,
});
export type Settings = z.infer<typeof SettingsSchema>;

/** What a customer changes: any of the settings, and any of the tasks. */
export const OverridesSchema = z.strictObject({
  routes: z.strictObject(taskRoutes).partial().optional(),
  pageMaxAgeMinutes: pageMaxAgeMinutes.optional(),
  retention: retention.partial().optional(),
});
export type Overrides = z.infer<typeof OverridesSchema>;

/** The windows that the overrides make longer, which no customer may do. */
export function longerWindows(
  defaults: Settings,
  overrides: Overrides | undefined,
): { field: keyof Settings["retention"]; max: number }[] {
  const fields = Object.keys(
    defaults.retention,
  ) as (keyof Settings["retention"])[];
  return fields
    .map((field) => ({ field, max: defaults.retention[field] }))
    .filter(({ field, max }) => (overrides?.retention?.[field] ?? 0) > max);
}

/** The first route of some tasks, from ROUTES. */
export type FirstRoutes = Partial<Record<Task, Route>>;

/**
 * The settings in force. A customer's value replaces the default's, field by
 * field and task by task. A route from the environment goes first among its
 * task's routes, and the others stay behind it.
 */
export function resolve(
  defaults: Settings,
  overrides: Overrides,
  env: { routes: FirstRoutes },
): Settings {
  const routes = { ...defaults.routes, ...overrides.routes };
  for (const task of TASKS) {
    const first = env.routes[task];
    if (!first) continue;
    const others = routes[task].filter((route) => route !== first);
    routes[task] = [first, ...others];
  }
  const retention = { ...defaults.retention, ...overrides.retention };
  return { ...defaults, ...overrides, routes, retention };
}
