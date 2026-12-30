// Asks the model for one rule, shows what it would change, and adds it to the
// customer's file once a person agrees. Run it with
// `pnpm rule "<what the rule should do>" [--approve]`, which is:
//   node --env-file-if-exists=.env.local --import tsx cli/rule.ts
//
// It runs as plain Node, outside Next.js, where src/lib/config.ts can't load,
// so cli/models.ts reads the keys and ROUTES, and cli/db.ts DATABASE_URL. With
// DATABASE_URL unset, stop `pnpm dev` first.
import path from "node:path";
import { createInterface } from "node:readline/promises";
import { parseArgs } from "node:util";

import { customer } from "../src/lib/customer";
import { printRules } from "../src/lib/rule-language";
import {
  approve,
  dryRun,
  proposeRule,
  type Effect,
} from "../src/lib/rule-proposal";
import { ruleFiles } from "../src/lib/rules";
import { query } from "./db";
import { modelFor } from "./models";

function describe({ id, label, changes, flags }: Effect): string {
  const what = [
    ...changes.map(({ field, from, to }) => `${field}: ${from} -> ${to}`),
    ...flags.map((field) => `${field}: to check`),
  ];
  return `  ${id} "${label}"\n    ${what.join("\n    ")}`;
}

async function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: { approve: { type: "boolean", default: false } },
  });
  const [request, ...rest] = positionals;
  if (!request?.trim() || rest.length > 0) {
    throw new Error('Usage: pnpm rule "<what the rule should do>" [--approve]');
  }
  if (values.approve && !process.stdin.isTTY) {
    throw new Error("--approve asks a person, so run it in a terminal.");
  }

  const rule = await proposeRule(request, modelFor("extract"));
  console.log(printRules([rule]));
  const { checked, effects } = await dryRun(query, rule);
  console.log(
    `It would change ${effects.length} of the ${checked} newest stored ${rule.on}s.`,
  );
  for (const effect of effects) console.log(describe(effect));

  const file = path.join("content", ruleFiles(customer.id)[1]);
  if (!values.approve) {
    console.log(
      `\nNothing is written. To keep the rule, add its line to ${file}, or run this again with --approve, which asks the model again.`,
    );
    return;
  }
  // Asked here, after the effect: the model may write another rule next time.
  const terminal = createInterface({
    input: process.stdin,
    output: process.stdout,
  });
  const answer = await terminal.question(`\nAdd this rule to ${file}? [y/N] `);
  terminal.close();
  if (!/^y(es)?$/i.test(answer.trim())) {
    console.log("Nothing is written.");
    return;
  }
  await approve(rule, file);
  console.log(`Added to ${file}. Run the tests, then commit it.`);
}

main()
  .catch((error: unknown) => {
    console.error(
      `Error: ${error instanceof Error ? error.message : String(error)}`,
    );
    process.exitCode = 1;
  })
  .finally(() => query.close());
