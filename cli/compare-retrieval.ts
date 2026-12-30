// Answers 10 questions twice, from the 5 best sections in a single call and
// with the research analyst, and prints both with their tokens and dollars.
// Run it with `pnpm compare:retrieval`, which is:
//   node --env-file-if-exists=.env.local --import tsx cli/compare-retrieval.ts
// The marks are kept by hand in docs/retrieval-comparison.md.
//
// Since 2026-12-28 both read only customerSections, as the analyst does in the
// app. Most of the 10 answers are in other sections, so a new run can't be
// compared with the marks.
//
// It runs as plain Node, outside Next.js, where src/lib/config.ts can't load,
// so it reads VOYAGE_API_KEY itself, the model's keys and ROUTES through
// cli/models.ts, and DATABASE_URL through cli/db.ts.
import { asOperator } from "../src/lib/actor";
import { voyage } from "../src/lib/embeddings";
import { investigate } from "../src/lib/investigate";
import { indexKnowledge } from "../src/lib/knowledge";
import { customerSections } from "../src/lib/knowledge-tools";
import { costOf, type Usage } from "../src/lib/providers";
import { topFive } from "../src/lib/top-five";
import { query } from "./db";
import { modelFor } from "./models";
import { QUESTIONS } from "./retrieval-questions";

type Run = { answer: string; usage: Usage; note: string; failed: boolean };

/** Runs one approach; a failure becomes its answer, so the rest go on. */
async function attempt(
  work: (usage: Usage) => Promise<{ answer: string; note: string }>,
): Promise<Run> {
  // Filled in as the work spends, so a failed run still counts its tokens.
  const usage: Usage = { inputTokens: 0, outputTokens: 0 };
  try {
    return { ...(await work(usage)), usage, failed: false };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return { answer: `FAILED: ${message}`, note: "", usage, failed: true };
  }
}

function add(total: Usage, usage: Usage) {
  total.inputTokens += usage.inputTokens;
  total.outputTokens += usage.outputTokens;
}

const dollars = (modelId: string, usage: Usage) =>
  `$${costOf(modelId, usage).toFixed(4)}`;

function format(modelId: string, usage: Usage): string {
  const [input, output] = [usage.inputTokens, usage.outputTokens].map((n) =>
    n.toLocaleString("en-US"),
  );
  return `${input} tokens in, ${output} out, ${dollars(modelId, usage)}`;
}

function print(modelId: string, name: string, { answer, usage, note }: Run) {
  console.log(`\n--- ${name}: ${format(modelId, usage)}`);
  if (note) console.log(note);
  console.log(`\n${answer}`);
}

async function main() {
  // One model for both, so the comparison measures retrieval, not model size.
  const model = modelFor("read");
  const { modelId } = model;
  const embedder = voyage(process.env.VOYAGE_API_KEY);
  const knowledge = { db: query, embedder, sections: customerSections };

  // Both approaches search the documents as they are now.
  await indexKnowledge(query, embedder);

  const compare = async (question: string) => {
    const [top, agent] = await Promise.all([
      attempt(async (usage) => {
        const result = await topFive(question, { model, knowledge });
        add(usage, result.usage);
        return {
          answer: result.answer,
          note: `Shown: ${result.sections.join(", ") || "nothing"}`,
        };
      }),
      attempt(async (usage) => {
        const { report, stopped, log } = await investigate(question, model, {
          knowledge,
          on: { spend: (_model, spent) => add(usage, spent) },
        });
        const calls = log.flatMap((e) => (e.kind === "tool" ? [e.name] : []));
        const end = stopped === "answered" ? "" : ` (stopped: ${stopped})`;
        return { answer: report, note: `Calls: ${calls.join(", ")}${end}` };
      }),
    ]);
    return { top, agent };
  };

  // All at once, printed in order.
  const runs = QUESTIONS.map(({ question }) => compare(question));
  const totals = {
    top: { inputTokens: 0, outputTokens: 0 },
    agent: { inputTokens: 0, outputTokens: 0 },
  };
  let failed = 0;
  for (const [i, { question, expected, sources }] of QUESTIONS.entries()) {
    const { top, agent } = await runs[i];
    console.log(`\n=== ${i + 1}. ${question}`);
    console.log(`Expected: ${expected}\nSources: ${sources.join(", ")}`);
    print(modelId, "Top 5", top);
    print(modelId, "Analyst", agent);
    console.log(
      `\nCost: top 5 ${dollars(modelId, top.usage)}, analyst ${dollars(modelId, agent.usage)}`,
    );
    add(totals.top, top.usage);
    add(totals.agent, agent.usage);
    failed += Number(top.failed) + Number(agent.failed);
  }

  const sum = ({ inputTokens, outputTokens }: Usage) =>
    inputTokens + outputTokens;
  console.log(`\n=== Totals on ${modelId}`);
  console.log(`Top 5: ${format(modelId, totals.top)}`);
  console.log(`Analyst: ${format(modelId, totals.agent)}`);
  if (sum(totals.top) > 0) {
    const ratio = sum(totals.agent) / sum(totals.top);
    console.log(`The analyst used ${ratio.toFixed(1)} times the tokens.`);
  }
  if (failed > 0) {
    console.log(`${failed} runs failed.`);
    process.exitCode = 1;
  }
}

asOperator(main)
  .catch((error: unknown) => {
    console.error(
      `Error: ${error instanceof Error ? error.message : String(error)}`,
    );
    process.exitCode = 1;
  })
  .finally(() => query.close());
