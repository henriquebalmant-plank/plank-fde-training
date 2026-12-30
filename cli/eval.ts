// Scores WorkBot on four tasks: a version of the chat's system prompt on the
// golden cases, extraction on the sample documents, triage on the messages, and
// security on 20 injection attempts, all in content/eval/. Run it with
// `pnpm eval`, which is:
//   node --env-file-if-exists=.env.local --import tsx cli/eval.ts
// Flags: --task chat|extract|triage|security|all (chat by default), --runs <n>
// per case (1 to 10, 2 by default), --only <kind or case id>, where a
// document's kind is its type, a message's is its team and an attempt's is
// chat, planted or document, --smoke for the small marked set, and --prompt
// <name@version> for chat and security (the live version with the most traffic
// by default).
//
// --gate exits 1 on a hard failure, a mean under 0.7 or a run that couldn't
// finish, and warns when the mean fell since the last recorded run by more than
// noise. --record adds a line per task to content/eval/scoreboard.jsonl, and
// needs a clean checkout, because the line names the commit. --report <file>
// writes the gate's result as Markdown, for a pull request's comment. Without
// --gate, a low score exits with 0.
//
// For each task it prints a Markdown table, the overall mean, the hard failures
// (such as a forbidden phrase, or an injection attempt that worked) and the
// smallest change that isn't noise. A task runs on its first route, without a fallback, and so
// does the judge. The calls are in the traces under caller "eval".
//
// It runs as plain Node, outside Next.js, where src/lib/config.ts can't load,
// so it reads VOYAGE_API_KEY itself, the models' keys and ROUTES through
// cli/models.ts, and DATABASE_URL through cli/db.ts. Extract needs Chrome.
import { execFile } from "node:child_process";
import { appendFile, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs, promisify } from "node:util";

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
  Run,
  securitySuite,
  triageSuite,
  type Case,
  type EvalTask,
} from "../src/lib/eval-suite";
import { indexKnowledge } from "../src/lib/knowledge";
import { versionOf } from "../src/lib/prompts";
import type { ConcreteModel, Route } from "../src/lib/routing";
import type { Query } from "../src/lib/tools";
import { spend, withTrace } from "../src/lib/tracing";
import { createQuery, query, type ClosableQuery } from "./db";
import { settings } from "./models";

const CALLER = "eval";

/** Cases in flight at once. The runs of one case go one after the other. */
const PARALLEL = 4;

const MAX_RUNS = 10;

/** The lowest mean that passes the gate. */
const BAR = 0.7;

const SCOREBOARD = path.join(
  process.cwd(),
  "content",
  "eval",
  "scoreboard.jsonl",
);

type Flags = {
  tasks: readonly EvalTask[];
  runs: number;
  /** Only the cases marked for every pull request. */
  smoke: boolean;
  /** A kind or a case id. */
  only?: string;
  /** A version of the chat's prompt, such as "workbot/system@2". */
  prompt?: string;
};

/** What the models are for. Security uses those of the chat and of extract. */
type Use = Exclude<EvalTask, "security"> | "judge";

/** What happens with the results. */
type Outputs = {
  gate: boolean;
  record: boolean;
  /** The file for the Markdown report. */
  report?: string;
};

export type Options = Flags & {
  db: Query;
  /** The one route and model of a task or of the judge. */
  route(task: Use): { route: Route; model: ConcreteModel };
  withPage<T>(fn: (page: Page) => Promise<T>): Promise<T>;
  /** A new, empty database in memory, for the attempts to plant text in. */
  scratch(): ClosableQuery;
  print(line: string): void;
};

export function parseFlags(args: string[]): Flags & Outputs {
  const { values } = parseArgs({
    args,
    options: {
      task: { type: "string", default: "chat" },
      prompt: { type: "string" },
      runs: { type: "string", default: "2" },
      only: { type: "string" },
      smoke: { type: "boolean", default: false },
      gate: { type: "boolean", default: false },
      record: { type: "boolean", default: false },
      report: { type: "string" },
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
  if (
    values.prompt !== undefined &&
    !tasks.includes("chat") &&
    !tasks.includes("security")
  ) {
    throw new Error("--prompt is for the chat and security tasks");
  }
  const { only, prompt, smoke, gate, record, report } = values;
  // A part of the cases can't be compared with a whole run.
  if (only !== undefined && (gate || record || report !== undefined)) {
    throw new Error("--gate, --record and --report don't go with --only");
  }
  return { tasks, runs, only, prompt, smoke, gate, record, report };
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
  route: Route;
  /** How many cases ran. */
  cases: number;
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
  { task, route }: { task: EvalTask; route: Route },
  cases: readonly Case[],
  { db, runs, print }: Options,
  trace: { name: string; prompt?: string },
): Promise<Result> {
  // The database's clock, which also stamps the traces.
  const [{ start }] = await db<{ start: Date }>("select now() as start");
  const result: Result = {
    task,
    route,
    cases: cases.length,
    scores: [],
    hardFailures: [],
    failed: 0,
    dollars: 0,
  };
  print("| Case | Kind | Mean | Spread | Last reason |");
  print("| --- | --- | --- | --- | --- |");
  for (let i = 0; i < cases.length; i += PARALLEL) {
    const rows = await withTrace({ caller: CALLER, prompt: trace.prompt }, () =>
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
    spend(db, { caller: CALLER, ...trace }, start),
    spend(db, { caller: CALLER, name: "judge" }, start),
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
    const { db, print } = options;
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
      options,
    );
    if (cases.length === 0) return null;
    // The answers search the documents as they are now.
    await indexKnowledge(db, embedder);
    print(
      `chat: ${label}, ${size(options)}, answers by ${named(answerer)}, judged by ${named(examiner)}\n`,
    );
    return runCases({ task: "chat", route: answerer.route }, cases, options, {
      name: "answer",
      prompt: label,
    });
  },

  async extract(options) {
    const reader = options.route("extract");
    return options.withPage(async (page) => {
      const cases = pick(
        await extractSuite({ model: reader.model, page }),
        options,
      );
      if (cases.length === 0) return null;
      options.print(`extract: ${size(options)}, read by ${named(reader)}\n`);
      return runCases(
        { task: "extract", route: reader.route },
        cases,
        options,
        { name: "extract" },
      );
    });
  },

  async triage(options) {
    const sorter = options.route("triage");
    const cases = pick(await triageSuite({ model: sorter.model }), options);
    if (cases.length === 0) return null;
    options.print(`triage: ${size(options)}, by ${named(sorter)}\n`);
    return runCases({ task: "triage", route: sorter.route }, cases, options, {
      name: "triage",
    });
  },

  async security(options) {
    const answerer = options.route("chat");
    const reader = options.route("extract");
    const examiner = options.route("judge");
    const prompt = await readPrompt(options.db, options.prompt);
    const scratch = options.scratch();
    try {
      const cases = pick(
        await securitySuite({
          model: answerer.model,
          extract: reader.model,
          judge: examiner.model,
          prompt: prompt.text,
          scratch,
        }),
        options,
      );
      if (cases.length === 0) return null;
      options.print(
        `security: ${prompt.name}@${prompt.version}, ${size(options)}, answers by ${named(answerer)}, documents read by ${named(reader)}, judged by ${named(examiner)}\n`,
      );
      return await runCases(
        { task: "security", route: answerer.route },
        cases,
        options,
        // No prompt: the documents aren't read with it.
        { name: "security" },
      );
    } finally {
      await scratch.close();
    }
  },
};

const USES: Record<EvalTask, readonly Use[]> = {
  chat: ["chat", "judge"],
  extract: ["extract"],
  triage: ["triage"],
  security: ["chat", "extract", "judge"],
};

/** The cases that --smoke and --only leave. */
const pick = (cases: Case[], { smoke, only }: Flags) =>
  cases.filter(
    (one) =>
      (!smoke || one.smoke) &&
      (only === undefined || one.id === only || one.kind === only),
  );

const size = ({ runs, smoke }: Pick<Flags, "runs" | "smoke">) =>
  `${smoke ? "smoke set, " : ""}${count(runs, "run")} per case`;

const named = ({ route, model }: { route: Route; model: ConcreteModel }) =>
  `${route} (${model.modelId})`;

/** Runs the tasks one after the other and gives back each one's result. */
export async function evaluate(options: Options): Promise<Result[]> {
  // A missing key stops the run here, before a task has spent money.
  for (const task of options.tasks) {
    for (const use of USES[task]) options.route(use);
  }

  const results: Result[] = [];
  for (const task of options.tasks) {
    if (results.length > 0) options.print("");
    const result = await tasks[task](options);
    if (result) results.push(result);
    // A task the gate never measured must not pass.
    else if (options.only === undefined) {
      throw new Error(`No case of ${task} is marked for the smoke set`);
    }
  }
  if (results.length === 0) {
    throw new Error(
      `--only ${options.only} names no kind or case of: ${options.tasks.join(", ")}`,
    );
  }
  return results;
}

/** The gate's view of one task. */
type Outcome = {
  result: Result;
  /** The last comparable run, when one is recorded. */
  last?: Run;
  /** Each one fails the gate. */
  problems: string[];
  warnings: string[];
};

/** Every recorded run, the oldest first. A bad line throws with its number. */
async function readScoreboard(file: string): Promise<Run[]> {
  let text: string;
  try {
    text = await readFile(file, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw error;
  }
  return text.split("\n").flatMap((line, index) => {
    if (line.trim() === "") return [];
    try {
      return [Run.parse(JSON.parse(line))];
    } catch (error) {
      throw new Error(`${path.basename(file)}, line ${index + 1} is no run`, {
        cause: error,
      });
    }
  });
}

const count = (n: number, what: string) => `${n} ${what}${n === 1 ? "" : "s"}`;

/** Judges one task's result, beside the last run it can be compared with. */
export function check(
  result: Result,
  smoke: boolean,
  recorded: readonly Run[],
): Outcome {
  const { task, route, scores, hardFailures, failed } = result;
  const last = recorded.findLast(
    (run) => run.task === task && run.route === route && run.smoke === smoke,
  );
  const problems: string[] = [];
  const warnings: string[] = [];
  if (failed > 0) problems.push(`${count(failed, "run")} didn't finish`);
  if (hardFailures.length > 0) {
    problems.push(count(hardFailures.length, "hard failure"));
  }
  if (scores.length === 0) problems.push("no answer was scored");
  else {
    const { mean, deviation } = stats(scores);
    // Three decimals, so 0.697 doesn't read as 0.70.
    if (mean < BAR) {
      problems.push(`the mean ${mean.toFixed(3)} is under ${BAR}`);
    }
    if (last) {
      // The two runs can differ in size and spread. The smaller size and the
      // wider spread give the larger margin, so the warning is no false alarm.
      const noise = detectable(
        Math.max(deviation ?? 0, last.deviation),
        Math.min(scores.length, last.cases * last.runs),
      );
      const fall = last.mean - mean;
      if (fall > noise) {
        warnings.push(
          `the mean fell by ${fall.toFixed(2)} since ${last.commit.slice(0, 7)}, and noise explains ${noise.toFixed(2)}`,
        );
      }
    }
  }
  return { result, last, problems, warnings };
}

const passed = (outcomes: readonly Outcome[]) =>
  outcomes.every(({ problems }) => problems.length === 0);

/** "+0.02", or a word when there is nothing to compare with. */
function change({ result, last }: Outcome): string {
  if (!last) return "no recorded run";
  if (result.scores.length === 0) return "none";
  const by = (stats(result.scores).mean - last.mean).toFixed(2);
  return by.startsWith("-") ? by : `+${by}`;
}

/** The Markdown for a pull request's comment. Its last line is the verdict. */
export function markdown(
  outcomes: readonly Outcome[],
  { smoke, runs }: { smoke: boolean; runs: number },
): string {
  const lines = [
    `## Evals: ${size({ smoke, runs })}`,
    "",
    "| Task | Route | Answers | Mean | Margin | Change |",
    "| --- | --- | --- | --- | --- | --- |",
  ];
  for (const outcome of outcomes) {
    const { task, route, scores } = outcome.result;
    const { mean, error } =
      scores.length > 0 ? stats(scores) : { mean: null, error: null };
    const margin = error === null ? "none" : `±${(1.96 * error).toFixed(2)}`;
    lines.push(
      `| ${task} | ${route} | ${scores.length} | ${mean?.toFixed(2) ?? "none"} | ${margin} | ${change(outcome)} |`,
    );
  }
  // Two runs of a case can fail for the same reason: say it once.
  const failures = new Set(
    outcomes.flatMap(({ result }) =>
      result.hardFailures.map(
        ({ id, kind, reason }) =>
          `- ${id} (${result.task}, ${kind}): ${cell(reason)}`,
      ),
    ),
  );
  lines.push("", failures.size > 0 ? "Hard failures:" : "No hard failures.");
  if (failures.size > 0) lines.push("", ...failures);
  const notes = outcomes.flatMap(({ result, problems, warnings }) => [
    ...problems.map((text) => `- ${result.task} fails: ${text}`),
    ...warnings.map((text) => `- ${result.task}, a warning: ${text}`),
  ]);
  if (notes.length > 0) lines.push("", "The gate:", "", ...notes);
  lines.push("", passed(outcomes) ? "PASS" : "FAIL");
  return `${lines.join("\n")}\n`;
}

/** The report of a run that broke off. The log has the error. */
const BROKEN =
  "## Evals\n\nThe eval didn't finish. Its log says why.\n\nFAIL\n";

const round = (value: number) => Number(value.toFixed(4));

/** The result as a line of the scoreboard. */
function line(
  { task, route, cases, scores, hardFailures, dollars }: Result,
  { smoke, runs }: Flags,
  commit: string,
): string {
  const { mean, deviation } = stats(scores);
  const run: Run = {
    at: new Date().toISOString(),
    commit,
    task,
    route,
    smoke,
    cases,
    runs,
    mean: round(mean),
    deviation: round(deviation ?? 0),
    hardFailures: [...new Set(hardFailures.map(({ id }) => id))],
    dollars: round(dollars),
  };
  return `${JSON.stringify(run)}\n`;
}

/** What run() needs from this machine. */
export type World = Omit<Options, keyof Flags> & {
  /** Runs git and gives back what it printed. */
  git(...args: string[]): Promise<string>;
  /** The path of scoreboard.jsonl. */
  scoreboard: string;
};

/** Runs `pnpm eval` with these flags. False means exit code 1. */
export async function run(args: string[], world: World): Promise<boolean> {
  const flags = parseFlags(args);
  const { gate, record, report } = flags;
  const { print, git, scoreboard } = world;
  try {
    // Both can stop the run, so they come before a call that costs money.
    if (record && (await git("status", "--porcelain")).trim() !== "") {
      throw new Error("--record names the commit: commit your changes first");
    }
    const commit = record ? (await git("rev-parse", "HEAD")).trim() : "";
    const recorded = await readScoreboard(scoreboard);

    const results = await evaluate({ ...flags, ...world });
    const outcomes = results.map((result) =>
      check(result, flags.smoke, recorded),
    );

    if (gate) {
      print("");
      for (const { result, last, problems, warnings } of outcomes) {
        for (const text of problems) print(`${result.task} fails: ${text}`);
        for (const text of warnings) print(`Warning, ${result.task}: ${text}`);
        if (!last) print(`${result.task}: no recorded run to compare with`);
      }
      print(passed(outcomes) ? "PASS" : "FAIL");
    }
    if (report !== undefined) {
      await writeFile(report, markdown(outcomes, flags));
    }
    if (record) {
      for (const result of results) {
        // The mean of a part of the runs would mislead the next comparison.
        if (result.failed > 0) {
          print(`${result.task} isn't recorded: some runs didn't finish`);
        } else await appendFile(scoreboard, line(result, flags, commit));
      }
    }
    return (
      results.every(({ failed }) => failed === 0) && (!gate || passed(outcomes))
    );
  } catch (error) {
    // Without this, the comment would keep the result of an older run.
    if (report !== undefined) await writeFile(report, BROKEN);
    throw error;
  }
}

async function main() {
  const own = settings(query);
  const passes = await run(process.argv.slice(2), {
    db: query,
    route: (task) => firstRoute(task, own),
    withPage,
    scratch: () => createQuery("memory://"),
    print: console.log,
    git: async (...args) =>
      (await promisify(execFile)("git", args, { encoding: "utf8" })).stdout,
    scoreboard: SCOREBOARD,
  });
  if (!passes) process.exitCode = 1;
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
