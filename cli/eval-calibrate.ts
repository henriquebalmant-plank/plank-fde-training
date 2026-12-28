// Measures how far to trust the evals' judge: a person and the judge score the
// same chat replies, and this counts how often they agree.
//   pnpm eval:calibrate --collect 20   writes 20 replies to
//     content/eval/labels.json, for a person to score from 0 to 1 in `human`,
//     with a `note` wherever the score isn't 1
//   pnpm eval:calibrate                has the judge score the same replies
// which is:
//   node --env-file-if-exists=.env.local --import tsx cli/eval-calibrate.ts
//
// The judge gets the reply and the criteria, never the person's score or note.
// The checks that code makes, forbidden phrases and required tools, are left
// out: they need no calibration. Its calls are in the traces under tenant "eval".
//
// It runs as plain Node, outside Next.js, where src/lib/config.ts can't load,
// so it reads VOYAGE_API_KEY itself, the models' keys and ROUTES through
// cli/models.ts, and DATABASE_URL through cli/db.ts.
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import type { LanguageModel } from "ai";
import { z } from "zod";

import { voyage } from "../src/lib/embeddings";
import {
  answer,
  Golden,
  judge,
  KINDS,
  stats,
  type AnswerOptions,
} from "../src/lib/eval";
import { firstRoute } from "../src/lib/eval-suite";
import { indexKnowledge } from "../src/lib/knowledge";
import { SYSTEM_PROMPT } from "../src/lib/system-prompt";
import { withTrace } from "../src/lib/tracing";
import { query } from "./db";
import { settings } from "./models";

const EVAL = path.join(process.cwd(), "content", "eval");

/** Calls in flight at once. */
const PARALLEL = 4;

/** The judge agrees with the person when it is at most this far away. */
const TOLERANCE = 0.25;

/** One reply, with the case it answers and what a person thinks of it. */
export const Label = z.strictObject({
  /** The case's id in golden.json. */
  id: z.string().min(1),
  question: z.string().min(1),
  criteria: z.string().min(1),
  reply: z.string(),
  /** The person's score, from 0 to 1. Null until they give it. */
  human: z.number().min(0).max(1).nullable(),
  /** Why the score isn't 1. */
  note: z.string(),
});
export type Label = z.infer<typeof Label>;

export function parseFlags(args: string[]): { collect?: number } {
  const { values } = parseArgs({
    args,
    options: { collect: { type: "string" } },
  });
  if (values.collect === undefined) return {};
  const collect = Number(values.collect);
  if (!Number.isInteger(collect) || collect < 1) {
    throw new Error("--collect must be a whole number from 1");
  }
  return { collect };
}

/** The first `count` cases, taking one of each kind in turn. */
export function inTurn(cases: readonly Golden[], count: number): Golden[] {
  if (count > cases.length) {
    throw new Error(`There are only ${cases.length} cases, not ${count}.`);
  }
  const queues = KINDS.map((kind) => cases.filter((one) => one.kind === kind));
  const picked: Golden[] = [];
  for (let round = 0; picked.length < count; round++) {
    picked.push(...queues.flatMap((queue) => queue.slice(round, round + 1)));
  }
  return picked.slice(0, count);
}

async function readLabels(file: string): Promise<Label[] | undefined> {
  let text: string;
  try {
    text = await readFile(file, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw error;
  }
  return z.array(Label).parse(JSON.parse(text));
}

/** Runs `work` on every item, a few at a time, and keeps each one's outcome. */
async function settle<T, R>(
  items: readonly T[],
  work: (item: T) => Promise<R>,
): Promise<PromiseSettledResult<R>[]> {
  const results: PromiseSettledResult<R>[] = [];
  for (let i = 0; i < items.length; i += PARALLEL) {
    results.push(
      ...(await Promise.allSettled(items.slice(i, i + PARALLEL).map(work))),
    );
  }
  return results;
}

type Options = {
  /** The labels file. */
  file: string;
  cases: readonly Golden[];
  model: LanguageModel;
  print(line: string): void;
};

/**
 * Writes `count` replies for a person to score. A file that already has scores
 * is never replaced, and that is checked before any model call.
 */
export async function collect({
  file,
  cases,
  model,
  print,
  count,
  ...options
}: Options & AnswerOptions & { count: number }): Promise<void> {
  const existing = await readLabels(file);
  if (existing?.some(({ human, note }) => human !== null || note !== "")) {
    throw new Error(`${file} already has a person's scores. Move it first.`);
  }
  const results = await settle(
    inTurn(cases, count),
    async (golden): Promise<Label> => ({
      id: golden.id,
      question: golden.question,
      criteria: golden.criteria,
      reply: (await answer(golden, SYSTEM_PROMPT, model, options)).text,
      human: null,
      note: "",
    }),
  );
  const labels = results.map((result) => {
    if (result.status === "rejected") throw result.reason;
    return result.value;
  });
  await writeFile(file, `${JSON.stringify(labels, null, 2)}\n`);
  print(`Wrote ${labels.length} replies to ${file}`);
}

/** Text inside a table cell. */
const cell = (text: string) => text.replace(/\s+/g, " ").replaceAll("|", "\\|");

const signed = (value: number) =>
  `${value < 0 ? "-" : "+"}${Math.abs(value).toFixed(2)}`;

/**
 * The judge's score beside the person's, a row per reply. Returns the lines
 * that sum it up, and how many replies the judge failed to score.
 */
export async function calibrate({
  file,
  cases,
  model,
  print,
}: Options): Promise<{ summary: string[]; failed: number }> {
  const labels = await readLabels(file);
  if (!labels?.length) {
    throw new Error("There are no replies. Run it with --collect 20 first.");
  }
  const scored = labels.map((label) => {
    // The judge is told the kind, which the labels file leaves to the case.
    const golden = cases.find(({ id }) => id === label.id);
    if (!golden) throw new Error(`There is no case ${label.id} in golden.json`);
    return { ...label, golden };
  });
  const missing = labels.filter(({ human }) => human === null);
  if (missing.length > 0) {
    throw new Error(
      `Score every reply first. ${missing.length} of ${labels.length} have no human score: ${missing.map(({ id }) => id).join(", ")}`,
    );
  }

  const results = await settle(
    scored,
    ({ golden, question, criteria, reply }) =>
      judge(
        { ...golden, question, criteria, mustNotContain: [], mustCall: [] },
        { text: reply, tools: [] },
        model,
      ),
  );

  print("| Case | Kind | Person | Judge | Offset | Agrees | Judge's reason |");
  print("| --- | --- | --- | --- | --- | --- | --- |");
  const offsets: number[] = [];
  let agreed = 0;
  results.forEach((result, i) => {
    const { id, golden } = scored[i];
    const human = scored[i].human ?? 0;
    const start = `| ${id} | ${golden.kind} | ${human.toFixed(2)} |`;
    if (result.status === "rejected") {
      const { reason } = result;
      const message = reason instanceof Error ? reason.message : String(reason);
      print(`${start} none | none | none | Failed: ${cell(message)} |`);
      return;
    }
    const { score, reason } = result.value;
    const offset = score - human;
    // Decimals such as 0.95 - 0.7 can end a hair above 0.25.
    const agrees = Math.abs(offset) <= TOLERANCE + 1e-9;
    offsets.push(offset);
    if (agrees) agreed++;
    print(
      `${start} ${score.toFixed(2)} | ${signed(offset)} | ${agrees ? "yes" : "no"} | ${cell(reason)} |`,
    );
  });

  const failed = results.length - offsets.length;
  const summary =
    offsets.length > 0
      ? [
          `Agreement ${agreed} of ${offsets.length} (within ${TOLERANCE} of the person)`,
          `The judge's average offset from the person: ${signed(stats(offsets).mean)}`,
        ]
      : ["The judge scored no reply"];
  if (failed > 0) summary.unshift(`Replies the judge failed on: ${failed}`);
  return { summary, failed };
}

async function main() {
  const flags = parseFlags(process.argv.slice(2));
  const file = path.join(EVAL, "labels.json");
  const cases = z
    .array(Golden)
    .parse(JSON.parse(await readFile(path.join(EVAL, "golden.json"), "utf8")));
  // One route: with the fallbacks behind it, the replies could mix two models.
  const { model } = firstRoute(
    flags.collect === undefined ? "judge" : "chat",
    settings(query),
  );
  const [{ start }] = await query<{ start: Date }>("select now() as start");
  const options = { file, cases, model, print: console.log };

  const summary = await withTrace(
    { tenant: "eval", prompt: undefined },
    async () => {
      if (flags.collect === undefined) {
        console.log(`Judged by ${model.modelId}\n`);
        const result = await calibrate(options);
        if (result.failed > 0) process.exitCode = 1;
        return result.summary;
      }
      const embedder = voyage(process.env.VOYAGE_API_KEY);
      // The answers search the documents as they are now.
      await indexKnowledge(query, embedder);
      const count = flags.collect;
      await collect({ ...options, count, db: query, embedder });
      return ["Score each reply from 0 to 1 in `human`."];
    },
  );

  const [spent] = await query<{ calls: number; dollars: number }>(
    `select count(*)::int as calls, coalesce(sum(dollars), 0)::float8 as dollars
     from traces where tenant = 'eval' and at >= $1`,
    [start],
  );
  console.log(`\n${spent.calls} model calls, $${spent.dollars.toFixed(4)}`);
  for (const line of summary) console.log(line);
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
