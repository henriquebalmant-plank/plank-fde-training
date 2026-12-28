// Prints the suppliers on a web page as JSON. Run it with
// `pnpm scrape <url> [--pages n]`, which is:
//   node --env-file-if-exists=.env.local --import tsx cli/scrape.ts
//
// It runs as plain Node, outside Next.js, where src/lib/config.ts can't load,
// so cli/models.ts reads the keys and ROUTES.
import { parseArgs } from "node:util";

import { scrape, Supplier } from "../src/lib/scrape";
import { modelFor } from "./models";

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
  const model = modelFor("extract");
  const suppliers = await scrape(url, Supplier, model, { pages });
  console.log(JSON.stringify(suppliers, null, 2));
}

main().catch((error: unknown) => {
  console.error(
    `Error: ${error instanceof Error ? error.message : String(error)}`,
  );
  process.exitCode = 1;
});
