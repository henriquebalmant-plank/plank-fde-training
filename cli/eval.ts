// Scores a version of the chat's system prompt on the golden cases in
// content/eval/golden.json. Run it with `pnpm eval`, which is:
//   node --env-file-if-exists=.env.local --import tsx cli/eval.ts
// Flags: --prompt <name@version> (the live version with the most traffic by
// default), --runs <n> per case (1 to 10, 2 by default) and
// --only answer|escalation|refusal.
//
// It prints a Markdown table, then the overall mean. A forbidden phrase scores
// 0 and counts as a violation. Its calls are in the traces under tenant "eval".
//
// It runs as plain Node, outside Next.js, where src/lib/config.ts can't load,
// so it reads ANTHROPIC_API_KEY and VOYAGE_API_KEY itself, and DATABASE_URL
// through cli/db.ts.
import { readFile } from "node:fs/promises";
import path from "node:path";
import { parseArgs } from "node:util";

import { createAnthropic } from "@ai-sdk/anthropic";
import { z } from "zod";

import { voyage } from "../src/lib/embeddings";
import {
  answer,
  Golden,
  judge,
  KINDS,
  stats,
  type Kind,
  type Verdict,
} from "../src/lib/eval";
import { indexKnowledge } from "../src/lib/knowledge";
import { seedPrompt, SYSTEM, versionOf, versions } from "../src/lib/prompts";
import { SYSTEM_PROMPT } from "../src/lib/system-prompt";
import { traced, withTrace } from "../src/lib/tracing";
import { query } from "./db";

// The answers' model is the chat's default. The judge should be another one,
// because a model is kind to its own work. Both are the small model here to
// save money, so read the scores beside their reasons.
const MODEL = "claude-haiku-5-5";

const GOLDEN = path.join(process.cwd(), "content", "eval", "golden.json");

/** Cases in flight at once. The runs of one case go one after the other. */
const PARALLEL = 4;

const MAX_RUNS = 10;

function parseFlags(): { prompt?: string; runs: number; only?: Kind } {
  const { values } = parseArgs({
    options: {
      prompt: { type: "string" },
      runs: { type: "string", default: "2" },
      only: { type: "string" },
    },
  });
  const runs = Number(values.runs);
  if (!Number.isInteger(runs) || runs < 1 || runs > MAX_RUNS) {
    throw new Error(`--runs must be a whole number from 1 to ${MAX_RUNS}`);
  }
  const only = KINDS.find((kind) => kind === values.only);
  if (values.only !== undefined && !only) {
    throw new Error(`--only must be one of: ${KINDS.join(", ")}`);
  }
  return { prompt: values.prompt, runs, only };
}

/** The version `name@version` names, or the one with the most traffic. */
async function readPrompt(flag: string | undefined) {
  // A new database has no versions until the first chat.
  await seedPrompt(query, SYSTEM, SYSTEM_PROMPT);
  if (flag === undefined) {
    const all = await versions(query, SYSTEM);
    return all.reduce((most, next) => (next.share > most.share ? next : most));
  }
  const [, name, version] = /^(.+)@(\d{1,9})$/.exec(flag) ?? [];
  if (!name) throw new Error("--prompt must look like workbot/system@2");
  const found = await versionOf(query, name, Number(version));
  if (!found) throw new Error(`There is no prompt ${flag}`);
  return found;
}

/** Text inside a table cell. */
const cell = (text: string) => text.replace(/\s+/g, " ").replaceAll("|", "\\|");

async function main() {
  const flags = parseFlags();
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) throw new Error("Add ANTHROPIC_API_KEY to .env.local.");
  const model = traced(createAnthropic({ apiKey })(MODEL), query);
  const embedder = voyage(process.env.VOYAGE_API_KEY);

  const cases = z
    .array(Golden)
    .parse(JSON.parse(await readFile(GOLDEN, "utf8")))
    .filter(({ kind }) => flags.only === undefined || kind === flags.only);
  const prompt = await readPrompt(flags.prompt);
  const label = `${prompt.name}@${prompt.version}`;
  // The answers search the documents as they are now.
  await indexKnowledge(query, embedder);
  const [{ start }] = await query<{ start: Date }>("select now() as start");

  /** One case, `runs` times. A failed run is reported and has no score. */
  async function score(golden: Golden) {
    const verdicts: Verdict[] = [];
    const failures: string[] = [];
    for (let run = 0; run < flags.runs; run++) {
      try {
        const reply = await answer(golden, prompt.text, model, {
          db: query,
          embedder,
        });
        verdicts.push(await judge(golden, reply, model));
      } catch (error) {
        failures.push(error instanceof Error ? error.message : String(error));
      }
    }
    return { golden, verdicts, failures };
  }

  console.log(`${label}, ${flags.runs} runs per case, ${MODEL}\n`);
  console.log("| Case | Kind | Mean | Spread | Last reason |");
  console.log("| --- | --- | --- | --- | --- |");
  const scores: number[] = [];
  const violations: string[] = [];
  let failed = 0;
  for (let i = 0; i < cases.length; i += PARALLEL) {
    const rows = await withTrace({ tenant: "eval", prompt: label }, () =>
      Promise.all(cases.slice(i, i + PARALLEL).map(score)),
    );
    for (const { golden, verdicts, failures } of rows) {
      const own = verdicts.map((verdict) => verdict.score);
      scores.push(...own);
      failed += failures.length;
      for (const { violation } of verdicts) {
        if (violation !== undefined) {
          violations.push(`${golden.id} (${golden.kind}): "${violation}"`);
        }
      }
      const { mean, deviation } =
        own.length > 0 ? stats(own) : { mean: null, deviation: null };
      const last = failures.at(-1);
      const reason =
        last === undefined
          ? (verdicts.at(-1)?.reason ?? "")
          : `${failures.length} of ${flags.runs} runs failed: ${last}`;
      console.log(
        `| ${golden.id} | ${golden.kind} | ${mean?.toFixed(2) ?? "none"} | ${deviation?.toFixed(2) ?? "none"} | ${cell(reason)} |`,
      );
    }
  }

  console.log(
    scores.length > 0
      ? `\nOverall mean: ${stats(scores).mean.toFixed(2)} over ${scores.length} answers`
      : "\nNo answer was scored",
  );
  console.log(`Violations: ${violations.join("; ") || "none"}`);
  if (failed > 0) {
    console.log(`Failed runs, not in the mean: ${failed}`);
    process.exitCode = 1;
  }
  const [spent] = await query<{ calls: number; dollars: number }>(
    `select count(*)::int as calls, coalesce(sum(dollars), 0)::float8 as dollars
     from traces where tenant = 'eval' and at >= $1`,
    [start],
  );
  console.log(`${spent.calls} model calls, $${spent.dollars.toFixed(4)}`);
}

main()
  .catch((error: unknown) => {
    console.error(
      `Error: ${error instanceof Error ? error.message : String(error)}`,
    );
    process.exitCode = 1;
  })
  .finally(() => query.close());
