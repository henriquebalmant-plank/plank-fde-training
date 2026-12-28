// Scores WorkBot on three tasks: a version of the chat's system prompt on the
// golden cases, extraction on the sample documents, and triage on the messages,
// all in content/eval/. Run it with `pnpm eval`, which is:
//   node --env-file-if-exists=.env.local --import tsx cli/eval.ts
// Flags: --task chat|extract|triage|all (chat by default), --runs <n> per case
// (1 to 10, 2 by default), --only <kind or case id>, where a document's kind is
// its type and a message's is its team, and --prompt <name@version> for the
// chat (the live version with the most traffic by default).
//
// For each task it prints a Markdown table, the overall mean, the hard failures
// (scored 0 by code alone, such as a forbidden phrase) and the smallest change
// that isn't noise. A task runs on its first route, without a fallback, and so
// does the judge. The calls are in the traces under tenant "eval".
//
// It runs as plain Node, outside Next.js, where src/lib/config.ts can't load,
// so it reads VOYAGE_API_KEY itself, the models' keys and ROUTES through
// cli/models.ts, and DATABASE_URL through cli/db.ts. Extract needs Chrome.
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import type { Page } from "playwright-core";

import { voyage } from "../src/lib/embeddings";
import { detectable, stats, type Verdict } from "../src/lib/eval";
import { withPage } from "../src/lib/eval-documents";
import {
  chatSuite,
  EVAL_TASKS,
  extractSuite,
  firstRoute,
  livePrompt,
  triageSuite,
  type Case,
  type EvalTask,
} from "../src/lib/eval-suite";
import { indexKnowledge } from "../src/lib/knowledge";
import { versionOf } from "../src/lib/prompts";
import type { ConcreteModel, Route } from "../src/lib/routing";
import type { Query } from "../src/lib/tools";
import { spend, withTrace } from "../src/lib/tracing";
import { query } from "./db";
import { settings } from "./models";

const TENANT = "eval";

/** Cases in flight at once. The runs of one case go one after the other. */
const PARALLEL = 4;

const MAX_RUNS = 10;

type Flags = {
  tasks: readonly EvalTask[];
  runs: number;
  /** A kind or a case id. */
  only?: string;
  /** A version of the chat's prompt, such as "workbot/system@2". */
  prompt?: string;
};

export type Options = Flags & {
  db: Query;
  /** The one route and model of a task or of the judge. */
  route(task: EvalTask | "judge"): { route: Route; model: ConcreteModel };
  withPage<T>(fn: (page: Page) => Promise<T>): Promise<T>;
  print(line: string): void;
};

export function parseFlags(args: string[]): Flags {
  const { values } = parseArgs({
    args,
    options: {
      task: { type: "string", default: "chat" },
      prompt: { type: "string" },
      runs: { type: "string", default: "2" },
      only: { type: "string" },
    },
  });
  const runs = Number(values.runs);
  if (!Number.isInteger(runs) || runs < 1 || runs > MAX_RUNS) {
    throw new Error(`--runs must be a whole number from 1 to ${MAX_RUNS}`);
  }
  const tasks =
    values.task === "all"
      ? EVAL_TASKS
      : EVAL_TASKS.filter((task) => task === values.task);
  if (tasks.length === 0) {
    throw new Error(`--task must be one of: ${EVAL_TASKS.join(", ")}, all`);
  }
  if (values.prompt !== undefined && !tasks.includes("chat")) {
    throw new Error("--prompt is for the chat task");
  }
  return { tasks, runs, only: values.only, prompt: values.prompt };
}

/** The version `name@version` names, or the one with the most traffic. */
async function readPrompt(db: Query, flag: string | undefined) {
  const live = await livePrompt(db);
  if (flag === undefined) return live;
  const [, name, version] = /^(.+)@(\d{1,9})$/.exec(flag) ?? [];
  if (!name) throw new Error("--prompt must look like workbot/system@2");
  const found = await versionOf(db, name, Number(version));
  if (!found) throw new Error(`There is no prompt ${flag}`);
  return found;
}

/** Text inside a table cell. */
const cell = (text: string) =>
  text.replace(/\s+/g, " ").replace(/(?<!\\)\|/g, "\\|");

/** One case, `runs` times. A failed run is reported and has no score. */
async function score(one: Case, runs: number) {
  const verdicts: Verdict[] = [];
  const failures: string[] = [];
  for (let run = 0; run < runs; run++) {
    try {
      verdicts.push(await one.run());
    } catch (error) {
      failures.push(error instanceof Error ? error.message : String(error));
    }
  }
  return { one, verdicts, failures };
}

/** What one task's run came to. */
export type Result = {
  task: EvalTask;
  /** One for each run that finished. */
  scores: number[];
  hardFailures: { id: string; kind: string; reason: string }[];
  /** Runs that couldn't finish. They have no score. */
  failed: number;
  /** The judge included. */
  dollars: number;
};

/** Runs the cases in batches, and prints a row for each and the summary. */
async function runCases(
  task: EvalTask,
  cases: readonly Case[],
  { db, runs, print }: Options,
  trace: { name: string; prompt?: string },
): Promise<Result> {
  // The database's clock, which also stamps the traces.
  const [{ start }] = await db<{ start: Date }>("select now() as start");
  const result: Result = {
    task,
    scores: [],
    hardFailures: [],
    failed: 0,
    dollars: 0,
  };
  print("| Case | Kind | Mean | Spread | Last reason |");
  print("| --- | --- | --- | --- | --- |");
  for (let i = 0; i < cases.length; i += PARALLEL) {
    const rows = await withTrace({ tenant: TENANT, prompt: trace.prompt }, () =>
      Promise.all(cases.slice(i, i + PARALLEL).map((one) => score(one, runs))),
    );
    for (const { one, verdicts, failures } of rows) {
      const own = verdicts.map((verdict) => verdict.score);
      result.scores.push(...own);
      result.failed += failures.length;
      for (const { hard, reason } of verdicts) {
        if (hard) {
          result.hardFailures.push({ id: one.id, kind: one.kind, reason });
        }
      }
      const { mean, deviation } =
        own.length > 0 ? stats(own) : { mean: null, deviation: null };
      const last = failures.at(-1);
      const reason =
        last === undefined
          ? (verdicts.at(-1)?.reason ?? "")
          : `${failures.length} of ${runs} runs failed: ${last}`;
      print(
        `| ${one.id} | ${one.kind} | ${mean?.toFixed(2) ?? "none"} | ${deviation?.toFixed(2) ?? "none"} | ${cell(reason)} |`,
      );
    }
  }

  const { scores, hardFailures, failed } = result;
  const total = scores.length > 0 ? stats(scores) : undefined;
  // The fleet's queue (scripts/fleet.mjs) reads the start of this line.
  print(
    total
      ? `\nOverall mean: ${total.mean.toFixed(2)} over ${scores.length} answers`
      : "\nNo answer was scored",
  );
  const listed = hardFailures.map(
    ({ id, kind, reason }) => `${id} (${kind}): ${reason}`,
  );
  print(`Hard failures: ${listed.join("; ") || "none"}`);
  if (failed > 0) print(`Failed runs, not in the mean: ${failed}`);
  const bills = await Promise.all([
    spend(db, { tenant: TENANT, ...trace }, start),
    spend(db, { tenant: TENANT, name: "judge" }, start),
  ]);
  const calls = bills.reduce((sum, bill) => sum + bill.calls, 0);
  result.dollars = bills.reduce((sum, bill) => sum + bill.dollars, 0);
  print(`${calls} model calls, $${result.dollars.toFixed(4)}`);
  if (total) {
    print(
      total.deviation === null
        ? "one answer can't tell a change from noise"
        : `a change under ${detectable(total.deviation, scores.length).toFixed(2)} is noise at this size`,
    );
  }
  return result;
}

/** Runs one task's cases on its route. Null when `--only` leaves none. */
const tasks: Record<EvalTask, (options: Options) => Promise<Result | null>> = {
  async chat(options) {
    const { db, only, print, runs } = options;
    const answerer = options.route("chat");
    const examiner = options.route("judge");
    const embedder = voyage(process.env.VOYAGE_API_KEY);
    const prompt = await readPrompt(db, options.prompt);
    const label = `${prompt.name}@${prompt.version}`;
    const cases = pick(
      await chatSuite({
        model: answerer.model,
        judge: examiner.model,
        prompt: prompt.text,
        db,
        embedder,
      }),
      only,
    );
    if (cases.length === 0) return null;
    // The answers search the documents as they are now.
    await indexKnowledge(db, embedder);
    print(
      `chat: ${label}, ${times(runs)}, answers by ${named(answerer)}, judged by ${named(examiner)}\n`,
    );
    return runCases("chat", cases, options, { name: "answer", prompt: label });
  },

  async extract(options) {
    const reader = options.route("extract");
    return options.withPage(async (page) => {
      const cases = pick(
        await extractSuite({ model: reader.model, page }),
        options.only,
      );
      if (cases.length === 0) return null;
      options.print(
        `extract: ${times(options.runs)}, read by ${named(reader)}\n`,
      );
      return runCases("extract", cases, options, { name: "extract" });
    });
  },

  async triage(options) {
    const sorter = options.route("triage");
    const cases = pick(
      await triageSuite({ model: sorter.model }),
      options.only,
    );
    if (cases.length === 0) return null;
    options.print(`triage: ${times(options.runs)}, by ${named(sorter)}\n`);
    return runCases("triage", cases, options, { name: "triage" });
  },
};

const pick = (cases: Case[], only: string | undefined) =>
  cases.filter(
    ({ id, kind }) => only === undefined || id === only || kind === only,
  );

const times = (runs: number) =>
  `${runs} ${runs === 1 ? "run" : "runs"} per case`;

const named = ({ route, model }: { route: Route; model: ConcreteModel }) =>
  `${route} (${model.modelId})`;

/** Runs the tasks one after the other and gives back each one's result. */
export async function evaluate(options: Options): Promise<Result[]> {
  // A missing key stops the run here, before a task has spent money.
  for (const task of options.tasks) options.route(task);
  if (options.tasks.includes("chat")) options.route("judge");

  const results: Result[] = [];
  for (const task of options.tasks) {
    if (results.length > 0) options.print("");
    const result = await tasks[task](options);
    if (result) results.push(result);
  }
  if (results.length === 0) {
    throw new Error(
      `--only ${options.only} names no kind or case of: ${options.tasks.join(", ")}`,
    );
  }
  return results;
}

async function main() {
  const flags = parseFlags(process.argv.slice(2));
  const own = settings(query);
  const results = await evaluate({
    ...flags,
    db: query,
    route: (task) => firstRoute(task, own),
    withPage,
    print: console.log,
  });
  if (results.some(({ failed }) => failed > 0)) process.exitCode = 1;
}

// Not when a test imports this file.
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main()
    .catch((error: unknown) => {
      console.error(
        `Error: ${error instanceof Error ? error.message : String(error)}`,
      );
      process.exitCode = 1;
    })
    .finally(() => query.close());
}
