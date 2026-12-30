// Explains a policy to a customer. Run it with `pnpm explain "<question>"`,
// which is: node --import tsx cli/explain.ts "<question>"
// In zsh, put a question with a $ in single quotes.
//
// It runs as plain Node, outside Next.js, on this machine's Claude Code
// sign-in: it loads no .env.local and drops an ANTHROPIC_API_KEY from the
// shell, which the Agent SDK would use instead. The search index is in the
// database of cli/db.ts: without DATABASE_URL that is .data/pg, so stop
// `pnpm dev` first.
import { styleText } from "node:util";

import { query } from "@anthropic-ai/claude-agent-sdk";

import { asOperator } from "../src/lib/actor";
import { explain, type TraceStep } from "../src/lib/explainer";
import { query as db } from "./db";

// Every agent runs on the small model, to keep a run cheap.
const MODEL = "claude-haiku-5-5";

/** Dim on a terminal only; styleText leaves piped output plain. */
function dim(text: string): string {
  return styleText("dim", text, { stream: process.stdout });
}

/** Such as "  12.3s  researcher    calls cat {...}". */
function formatStep({ ms, agent, action }: TraceStep): string {
  const seconds = `${(ms / 1000).toFixed(1)}s`.padStart(7);
  return dim(`${seconds}  ${agent.padEnd(12)}  ${action}`);
}

async function main() {
  delete process.env.ANTHROPIC_API_KEY;
  const question = process.argv.slice(2).join(" ").trim();
  if (!question) throw new Error('Usage: pnpm explain "<question>"');

  const { approved, cost, turns } = await explain(
    question,
    {
      trace: (step) => console.log(formatStep(step)),
      text: (reply) => console.log(`\n${reply}\n`),
    },
    // No embedder: this script reads no keys, so search goes by words.
    { db },
    query,
    MODEL,
  );
  const status = approved
    ? "Approved"
    : "Not approved: a person must finish it";
  console.log(dim(`${status}. ${turns} turns, $${cost.toFixed(4)}.`));
}

asOperator(main)
  .catch((error: unknown) => {
    console.error(
      `Error: ${error instanceof Error ? error.message : String(error)}`,
    );
    process.exitCode = 1;
  })
  .finally(() => db.close());
