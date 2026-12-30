// Runs the same research agent on LangGraph.js, the Claude Agent SDK and the
// OpenAI Agents SDK, and prints what each run took. Run it with
// `pnpm frameworks`, which is:
//   node --env-file-if-exists=.env.local --import tsx cli/frameworks.ts
// Flags: --only langgraph|claude|openai, --topic <id> from
// content/eval/topics.json, and --thread <id>, with which a LangGraph run that
// was stopped continues from its last checkpoint when started again.
//
// The table goes to stdout and the progress to stderr. Each report is saved as
// .data/frameworks/<framework>-<topic>.md.
//
// It runs as plain Node, outside Next.js, where src/lib/config.ts can't load,
// so it reads ANTHROPIC_API_KEY, BRAVE_SEARCH_KEY, VOYAGE_API_KEY and
// DATABASE_URL itself.
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { parseArgs } from "node:util";

import { z } from "zod";

import { asOperator } from "../src/lib/actor";
import { voyage } from "../src/lib/embeddings";
import type { RunOptions, RunResult } from "../src/lib/frameworks/researcher";
import { indexKnowledge } from "../src/lib/knowledge";
import { query } from "./db";
import {
  FRAMEWORKS,
  HEADER,
  row,
  totals,
  type Framework,
  type Run,
} from "./frameworks-table";

const TOPICS = path.join(process.cwd(), "content", "eval", "topics.json");
const REPORTS = path.join(process.cwd(), ".data", "frameworks");

const Topics = z.array(z.object({ id: z.string(), question: z.string() }));
type Topic = z.output<typeof Topics>[number];

type Options = RunOptions & { databaseUrl?: string; threadId?: string };

/** Each framework loads only when it runs, and before its clock starts. */
const load: Record<
  Framework,
  () => Promise<(question: string, options: Options) => Promise<RunResult>>
> = {
  langgraph: async () =>
    (await import("../src/lib/frameworks/langgraph")).runLangGraph,
  claude: async () => (await import("../src/lib/frameworks/claude")).runClaude,
  openai: async () => (await import("../src/lib/frameworks/openai")).runOpenAI,
};

function parseFlags(topics: Topic[], databaseUrl: string | undefined) {
  const { values } = parseArgs({
    options: {
      only: { type: "string" },
      topic: { type: "string" },
      thread: { type: "string" },
    },
  });
  const only = FRAMEWORKS.find((name) => name === values.only);
  if (values.only !== undefined && !only) {
    throw new Error(`--only must be one of: ${FRAMEWORKS.join(", ")}`);
  }
  const topic = topics.find(({ id }) => id === values.topic);
  if (values.topic !== undefined && !topic) {
    throw new Error(
      `--topic must be one of: ${topics.map(({ id }) => id).join(", ")}`,
    );
  }
  if (values.thread !== undefined) {
    // A thread holds one run, so it can't be shared by several topics.
    if (!values.thread || only !== "langgraph" || !topic) {
      throw new Error("--thread needs an id, --only langgraph and --topic");
    }
    // Without Postgres the checkpoints would end with the process.
    if (!/^postgres(ql)?:\/\//.test(databaseUrl ?? "")) {
      throw new Error("--thread needs a postgres:// DATABASE_URL");
    }
  }
  return {
    frameworks: only ? [only] : FRAMEWORKS,
    topics: topic ? [topic] : topics,
    threadId: values.thread,
  };
}

async function main() {
  const databaseUrl = process.env.DATABASE_URL;
  const all = Topics.parse(JSON.parse(await readFile(TOPICS, "utf8")));
  const { frameworks, topics, threadId } = parseFlags(all, databaseUrl);
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) throw new Error("Add ANTHROPIC_API_KEY to .env.local.");
  const embedder = voyage(process.env.VOYAGE_API_KEY);

  // Before any clock starts, so the first run doesn't pay for the index.
  await indexKnowledge(query, embedder);
  await mkdir(REPORTS, { recursive: true });

  const runs: Run[] = [];
  console.log(HEADER);
  // One at a time, so the runs don't slow each other down.
  for (const framework of frameworks) {
    for (const { id, question } of topics) {
      const name = `${framework}-${id}`;
      try {
        const start = await load[framework]();
        const result = await start(question, {
          apiKey,
          braveKey: process.env.BRAVE_SEARCH_KEY || undefined,
          knowledge: { db: query, embedder },
          databaseUrl,
          threadId,
          onTool: (tool, input) =>
            console.error(
              `${name}: ${tool} ${JSON.stringify(input)?.slice(0, 160)}`,
            ),
        });
        await writeFile(path.join(REPORTS, `${name}.md`), `${result.report}\n`);
        const run = { framework, topic: id, result };
        runs.push(run);
        console.log(row(run));
      } catch (error) {
        console.error(
          `${name} failed: ${error instanceof Error ? error.message : String(error)}`,
        );
        process.exitCode = 1;
      }
    }
  }
  for (const total of totals(runs)) console.log(total);
}

asOperator(main)
  .catch((error: unknown) => {
    console.error(
      `Error: ${error instanceof Error ? error.message : String(error)}`,
    );
    process.exitCode = 1;
  })
  .finally(() => query.close());
