// Compares the routes: runs the evals of chat, extract and triage on both sizes
// of each provider. Run it with `pnpm routes`, which is:
//   node --env-file-if-exists=.env.local --import tsx cli/routes.ts
// Flags: --task chat|extract|triage and --provider anthropic|openai (all by
// default), and --runs <n> per case (1 to 10, 1 by default).
//
// It prints a Markdown table, then the calls and dollars of the whole run,
// judge included. A provider without a key has rows that say "no key"; any
// other failure ends the run with exit code 1. The calls are in the traces
// under tenant "routes", one name per row, and the dollars and p95 come from
// there. ROUTES=judge=anthropic/large changes the judge.
//
// It runs as plain Node, outside Next.js, where src/lib/config.ts can't load,
// so it reads VOYAGE_API_KEY itself, DATABASE_URL through cli/db.ts, and the
// providers' keys and ROUTES through cli/models.ts. Extract needs Chrome.
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { z } from "zod";

import { voyage } from "../src/lib/embeddings";
import {
  answer,
  Golden,
  IntakeCase,
  judge,
  stats,
  triageScore,
} from "../src/lib/eval";
import {
  documentScore,
  expectedDocuments,
  readDocument,
  withPage,
} from "../src/lib/eval-documents";
import { indexKnowledge } from "../src/lib/knowledge";
import { seedPrompt, SYSTEM, versions } from "../src/lib/prompts";
import {
  allRoutes,
  modelOf,
  parts,
  type ConcreteModel,
  type ProviderName,
  type Route,
  type Settings,
} from "../src/lib/routing";
import { SYSTEM_PROMPT } from "../src/lib/system-prompt";
import type { Query } from "../src/lib/tools";
import { spend, withTrace } from "../src/lib/tracing";
import { triage } from "../src/lib/triage";
import { query } from "./db";
import { modelFor, settings } from "./models";

const TENANT = "routes";

/** The tasks with an eval. */
const TASKS = ["chat", "extract", "triage"] as const;
type Task = (typeof TASKS)[number];

const PROVIDERS = [...new Set(allRoutes.map((route) => parts(route)[0]))];

/** Cases in flight at once. */
const PARALLEL = 4;

const MAX_RUNS = 10;

type Flags = {
  tasks: readonly Task[];
  providers: readonly ProviderName[];
  runs: number;
};

export type Options = Flags & {
  db: Query;
  keys: Settings["keys"];
  /** The route's model alone: a fallback would mix two models in one row. */
  model(route: Route): ConcreteModel;
  judge(): ConcreteModel;
  print(line: string): void;
};

export function parseFlags(args: string[]): Flags {
  const { values } = parseArgs({
    args,
    options: {
      task: { type: "string" },
      provider: { type: "string" },
      runs: { type: "string", default: "1" },
    },
  });
  const runs = Number(values.runs);
  if (!Number.isInteger(runs) || runs < 1 || runs > MAX_RUNS) {
    throw new Error(`--runs must be a whole number from 1 to ${MAX_RUNS}`);
  }
  return {
    tasks: pick("task", TASKS, values.task),
    providers: pick("provider", PROVIDERS, values.provider),
    runs,
  };
}

/** The one value the flag names, or all of them without the flag. */
function pick<T extends string>(
  flag: string,
  all: readonly T[],
  value: string | undefined,
): readonly T[] {
  if (value === undefined) return all;
  const found = all.find((one) => one === value);
  if (!found) throw new Error(`--${flag} must be one of: ${all.join(", ")}`);
  return [found];
}

const readCases = async (file: string): Promise<unknown> =>
  JSON.parse(
    await readFile(path.join(process.cwd(), "content", "eval", file), "utf8"),
  );

/**
 * The score of every case, `runs` times each. A failure is thrown only once
 * the calls beside it have ended, so that their traces are stored.
 */
async function scoreAll<T>(
  cases: readonly T[],
  runs: number,
  score: (one: T) => Promise<number>,
): Promise<number[]> {
  const all = Array.from({ length: runs }, () => cases).flat();
  const scores: number[] = [];
  for (let i = 0; i < all.length; i += PARALLEL) {
    const batch = await Promise.allSettled(
      all.slice(i, i + PARALLEL).map(score),
    );
    for (const result of batch) {
      if (result.status === "rejected") throw result.reason;
      scores.push(result.value);
    }
  }
  return scores;
}

/** Runs a task's eval on a model, with its calls traced under `name`. */
type Eval = (model: ConcreteModel, name: string) => Promise<number[]>;

/** Prepares each task's eval once, for all of its rows. */
const evals: Record<Task, (options: Options) => Promise<Eval>> = {
  async chat({ db, runs, judge: judgeModel }) {
    const judging = judgeModel();
    const cases = z.array(Golden).parse(await readCases("golden.json"));
    const embedder = voyage(process.env.VOYAGE_API_KEY);
    // A new database has no versions until the first chat. The answers use the
    // version with the most traffic, and the documents as they are now.
    await seedPrompt(db, SYSTEM, SYSTEM_PROMPT);
    const prompt = (await versions(db, SYSTEM)).reduce((most, next) =>
      next.share > most.share ? next : most,
    );
    await indexKnowledge(db, embedder);
    return (model, name) =>
      scoreAll(cases, runs, async (golden) => {
        const reply = await answer(
          golden,
          prompt.text,
          model,
          { db, embedder },
          name,
        );
        return (await judge(golden, reply, judging)).score;
      });
  },

  async extract({ runs }) {
    const documents = await expectedDocuments();
    return (model, name) =>
      withPage((first) =>
        scoreAll(documents, runs, async ([file, expected]) => {
          const page = await first.context().newPage();
          try {
            const result = await withTrace({ name }, () =>
              readDocument(file, expected, page, model),
            );
            if (result.failure) throw result.failure.error;
            return documentScore(expected, result);
          } finally {
            await page.close();
          }
        }),
      );
  },

  async triage({ runs }) {
    const cases = z.array(IntakeCase).parse(await readCases("intake.json"));
    return (model, name) =>
      scoreAll(cases, runs, async (one) =>
        triageScore(
          one,
          await withTrace({ name }, () => triage(one.message, model)),
        ),
      );
  },
};

const row = (...cells: string[]) => `| ${cells.join(" | ")} |`;

/** Prints the table as its rows are measured, then what the run cost. */
export async function compare(options: Options): Promise<void> {
  const { tasks, providers, runs, db, keys, model, print } = options;
  const measured = providers.some((provider) => keys[provider]);
  // The database's clock, which also stamps the traces. Without a key there is
  // nothing to measure, so the database stays closed.
  const since = measured
    ? (await db<{ now: Date }>("select now() as now"))[0].now
    : undefined;

  print(`${runs} ${runs === 1 ? "run" : "runs"} per case\n`);
  print(
    row(
      "Task",
      "Provider",
      "Size",
      "Model",
      "Mean score",
      "Standard deviation",
      "Dollars per case",
      "p95",
    ),
  );
  print(row(...Array.from({ length: 8 }, () => "---")));
  try {
    for (const task of tasks) {
      const run = measured ? await evals[task](options) : undefined;
      for (const route of allRoutes) {
        const [provider, size] = parts(route);
        if (!providers.includes(provider)) continue;
        const tested = model(route);
        const start = [task, provider, size, tested.modelId];
        if (!run || !since || !keys[provider]) {
          print(row(...start, "no key", "no key", "no key", "no key"));
          continue;
        }
        const name = `${task} ${route}`;
        const scores = await withTrace(
          { tenant: TENANT, prompt: undefined },
          () => run(tested, name),
        );
        const { mean, deviation } = stats(scores);
        const { dollars, p95 } = await spend(
          db,
          { tenant: TENANT, name },
          since,
        );
        print(
          row(
            ...start,
            mean.toFixed(2),
            deviation?.toFixed(2) ?? "none",
            `$${(dollars / scores.length).toFixed(4)}`,
            p95 === null ? "none" : `${(p95 / 1000).toFixed(1)} s`,
          ),
        );
      }
    }
  } finally {
    // A run that fails has still spent money.
    const [total] = since
      ? await db<{ calls: number; dollars: number }>(
          `select count(*)::int as calls,
             coalesce(sum(dollars), 0)::float8 as dollars
           from traces where tenant = $1 and at >= $2`,
          [TENANT, since],
        )
      : [{ calls: 0, dollars: 0 }];
    print(`\n${total.calls} model calls, $${total.dollars.toFixed(4)}`);
  }
}

async function main() {
  const flags = parseFlags(process.argv.slice(2));
  const own = settings(query);
  await compare({
    ...flags,
    db: query,
    keys: own.keys,
    model: (route) => modelOf(route, own),
    judge: () => modelFor("judge", query),
    print: console.log,
  });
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
