// Does a task in a browser from screenshots. Run it with
// `pnpm browse --start <url> "<task>"`, which is:
//   node --env-file-if-exists=.env.local --import tsx cli/browse.ts
//
// It runs as plain Node, outside Next.js, where src/lib/config.ts can't load,
// so it reads ANTHROPIC_API_KEY itself. Each step is one model call with an
// image.
import { parseArgs } from "node:util";

import { createAnthropic } from "@ai-sdk/anthropic";

import { browse, chromeBrowser, type Step } from "../src/lib/browser-agent";

const MODEL = "claude-haiku-5-5";

/** Such as `click 412,96: Focus the invoice field`. */
function format({ action, outcome }: Step): string {
  const { type, why, ...input } = action;
  // done and give_up carry the result, which is printed at the end.
  const ends = type === "done" || type === "give_up";
  const details = ends ? "" : ` ${Object.values(input).join(",")}`;
  return `${type}${details}: ${why}${outcome ? ` (${outcome})` : ""}`;
}

async function main() {
  const { values, positionals } = parseArgs({
    options: { start: { type: "string" } },
    allowPositionals: true,
  });
  const task = positionals.join(" ").trim();
  if (!values.start || !task) {
    throw new Error('Usage: pnpm browse --start <url> "<task>"');
  }
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) throw new Error("Add ANTHROPIC_API_KEY to .env.local.");
  const model = createAnthropic({ apiKey })(MODEL);

  const browser = await chromeBrowser(values.start);
  try {
    let count = 0;
    const { status, result } = await browse(
      task,
      values.start,
      model,
      browser,
      { on: { step: (step) => console.log(`${++count}. ${format(step)}`) } },
    );
    console.log(`\n${status === "gave_up" ? "Gave up: " : ""}${result}`);
    if (status !== "done") process.exitCode = 1;
  } finally {
    await browser.close();
  }
}

main().catch((error: unknown) => {
  console.error(
    `Error: ${error instanceof Error ? error.message : String(error)}`,
  );
  process.exitCode = 1;
});
