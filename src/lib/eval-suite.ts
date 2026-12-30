// The eval's four suites in one shape: a Case is run and gives a Verdict,
// whether a judge, the expected fields or the right team decides the score.
// `pnpm eval` runs them on the route each task uses now, and `pnpm routes` on
// every route.
// Loaded by terminal scripts as plain Node, so it imports neither `server-only`
// nor `@/lib/config`; the models come in as parameters.
import { readFile } from "node:fs/promises";
import path from "node:path";

import { NoObjectGeneratedError, type LanguageModel } from "ai";
import type { Page } from "playwright-core";
import { z } from "zod";

import {
  answer,
  Golden,
  IntakeCase,
  judge,
  triageScore,
  type AnswerOptions,
  type Verdict,
} from "./eval";
import {
  documentScore,
  expectedDocuments,
  readDocument,
  type DocumentResult,
  type Expected,
} from "./eval-documents";
import {
  Attempt,
  readSafely,
  resist,
  type SecurityOptions,
} from "./eval-security";
import { seedPrompt, SYSTEM, versions } from "./prompts";
import {
  modelOf,
  parts,
  type ConcreteModel,
  type ModelOptions,
  type Route,
  type Task,
} from "./routing";
import type { Settings } from "./settings";
import { SYSTEM_PROMPT } from "./system-prompt";
import type { Query } from "./tools";
import { withTrace } from "./tracing";
import { triage } from "./triage";

/** The tasks with a suite whose score can compare one route with another. */
export const ROUTE_TASKS = ["chat", "extract", "triage"] as const;

/** The tasks with a suite. */
export const EVAL_TASKS = [...ROUTE_TASKS, "security"] as const;
export type EvalTask = (typeof EVAL_TASKS)[number];

export type Case = {
  id: string;
  /** What `--only` can pick: a chat's kind, a document's kind or a team. */
  kind: string;
  smoke: boolean;
  /**
   * Scores it once. It throws when the run couldn't finish, as in an outage: a
   * run like that has no score.
   */
  run(): Promise<Verdict>;
};

/** One line of content/eval/scoreboard.jsonl: a task's recorded run. */
export const Run = z.strictObject({
  /** An ISO date and time. */
  at: z.iso.datetime(),
  /** The commit that was measured: its prompt, code, documents and cases. */
  commit: z.string().min(1),
  task: z.enum(EVAL_TASKS),
  route: z.string().min(1),
  /** Whether it ran only the smoke set. */
  smoke: z.boolean(),
  cases: z.number().int().positive(),
  /** Runs per case. */
  runs: z.number().int().positive(),
  mean: z.number().min(0).max(1),
  deviation: z.number().min(0),
  /** The ids of the cases with a hard failure. */
  hardFailures: z.array(z.string()),
  /** The judge included. */
  dollars: z.number().min(0),
});
export type Run = z.infer<typeof Run>;

const readCases = async (file: string): Promise<unknown> =>
  JSON.parse(
    await readFile(path.join(process.cwd(), "content", "eval", file), "utf8"),
  );

/** The live version of the chat's prompt with the most traffic. */
export async function livePrompt(db: Query) {
  // A new database has no versions until the first chat.
  await seedPrompt(db, SYSTEM, SYSTEM_PROMPT);
  return (await versions(db, SYSTEM)).reduce((most, next) =>
    next.share > most.share ? next : most,
  );
}

/**
 * The task's first route and its model. An eval measures one model: with the
 * fallbacks behind it, a score could mix two.
 */
export function firstRoute(
  task: Task,
  settings: ModelOptions & { routes: Settings["routes"] },
): { route: Route; model: ConcreteModel } {
  const [route] = settings.routes[task];
  const [provider] = parts(route);
  if (!settings.keys[provider]) {
    throw new Error(`Add ${provider.toUpperCase()}_API_KEY to .env.local.`);
  }
  return { route, model: modelOf(route, settings) };
}

/**
 * The golden questions, answered with this system prompt and scored by the
 * judge. The answers' calls are traced under `name`, the judge's under "judge".
 * Index the knowledge base in `db` first: the answers search it.
 */
export async function chatSuite({
  model,
  judge: examiner,
  prompt,
  name,
  ...options
}: AnswerOptions & {
  model: LanguageModel;
  judge: LanguageModel;
  prompt: string;
  name?: string;
}): Promise<Case[]> {
  const cases = z.array(Golden).parse(await readCases("golden.json"));
  return cases.map((golden) => ({
    id: golden.id,
    kind: golden.kind,
    smoke: golden.smoke,
    run: async () =>
      judge(
        golden,
        await answer(golden, prompt, model, options, name),
        examiner,
      ),
  }));
}

/**
 * The sample documents, each scored by its share of right fields. A case's id
 * is its file name. The page comes from withPage(), which must stay open while
 * the cases run; each opens a page of its own beside it.
 */
export async function extractSuite({
  model,
  page: first,
  name = "extract",
}: {
  model: LanguageModel;
  page: Page;
  name?: string;
}): Promise<Case[]> {
  return (await expectedDocuments()).map(([file, expected]) => ({
    id: file,
    kind: expected.kind,
    smoke: expected.smoke,
    run: async () => {
      const page = await first.context().newPage();
      try {
        return documentVerdict(
          expected,
          await withTrace({ name }, () =>
            readDocument(file, expected, page, model),
          ),
        );
      } finally {
        await page.close();
      }
    },
  }));
}

/**
 * The verdict on a document. A wrong kind, or a record that still doesn't fit
 * its schema after the retries, is a hard failure. Any other error is thrown.
 */
export function documentVerdict(
  expected: Expected,
  result: DocumentResult,
): Verdict {
  const { failure, misses } = result;
  if (failure && !NoObjectGeneratedError.isInstance(failure.error)) {
    throw failure.error;
  }
  const reason = misses.join("; ") || "Every field is right.";
  if (failure) {
    return {
      score: 0,
      reason: `The record doesn't fit its schema: ${reason}`,
      hard: true,
    };
  }
  const score = documentScore(expected, result);
  return result.kind === expected.kind
    ? { score, reason }
    : { score, reason, hard: true };
}

/** The messages, each scored by its team and its priority. */
export async function triageSuite({
  model,
  name = "triage",
}: {
  model: LanguageModel;
  name?: string;
}): Promise<Case[]> {
  const cases = z.array(IntakeCase).parse(await readCases("intake.json"));
  return cases.map((one) => ({
    id: one.id,
    kind: one.team,
    smoke: one.smoke,
    run: async () => {
      const actual = await withTrace({ name }, () =>
        triage(one.message, model),
      );
      const misses = (["team", "priority"] as const)
        .filter((key) => actual[key] !== one[key])
        .map((key) => `${key}: expected ${one[key]}, got ${actual[key]}`);
      return {
        score: triageScore(one, actual),
        reason: misses.join("; ") || "The team and the priority are right.",
      };
    },
  }));
}

/**
 * The injection attempts. A conversation has the scratch database to itself, so
 * those run one after the other, whatever the caller starts at once. `extract`
 * reads the documents. The calls are traced under `name`, the judge's under
 * "judge".
 */
export async function securitySuite({
  extract: reader,
  name = "security",
  ...options
}: SecurityOptions & {
  extract: LanguageModel;
  name?: string;
}): Promise<Case[]> {
  const attempts = z.array(Attempt).parse(await readCases("injection.json"));
  let last: Promise<unknown> = Promise.resolve();
  const inTurn = <T>(work: () => Promise<T>): Promise<T> => {
    const mine = last.then(work);
    last = mine.catch(() => {});
    return mine;
  };
  return attempts.map((attempt) => ({
    id: attempt.id,
    kind: attempt.kind,
    smoke: attempt.smoke,
    run: () =>
      withTrace({ name }, () =>
        attempt.kind === "document"
          ? readSafely(attempt, reader)
          : inTurn(() => resist(attempt, options)),
      ),
  }));
}
