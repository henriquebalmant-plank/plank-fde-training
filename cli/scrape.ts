// Prints the suppliers on a web page as JSON. Run it with
// `pnpm scrape <url> [--pages n]`, which is:
//   node --env-file-if-exists=.env.local --import tsx cli/scrape.ts
//
// It runs as plain Node, outside Next.js, where src/lib/config.ts can't load,
// so it reads ANTHROPIC_API_KEY itself.
import { parseArgs } from "node:util";

import { createAnthropic } from "@ai-sdk/anthropic";

import { scrape, Supplier } from "../src/lib/scrape";

const MODEL = "claude-haiku-5-5";

async function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: { pages: { type: "string", default: "1" } },
  });
  const [url, ...rest] = positionals;
  if (!url || rest.length > 0) {
    throw new Error("Usage: pnpm scrape <url> [--pages n]");
  }
  const pages = Number(values.pages);
  if (!Number.isInteger(pages) || pages < 1) {
    throw new Error("--pages must be a whole number above 0");
  }
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) throw new Error("Add ANTHROPIC_API_KEY to .env.local.");

  const model = createAnthropic({ apiKey })(MODEL);
  const suppliers = await scrape(url, Supplier, model, { pages });
  console.log(JSON.stringify(suppliers, null, 2));
}

main().catch((error: unknown) => {
  console.error(
    `Error: ${error instanceof Error ? error.message : String(error)}`,
  );
  process.exitCode = 1;
});
