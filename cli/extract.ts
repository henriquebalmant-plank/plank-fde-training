// Prints the record in a document as JSON. Run it with
// `pnpm extract <file or url> [--as invoice|email|letter|job]`, which is:
//   node --env-file-if-exists=.env.local --import tsx cli/extract.ts
//
// It runs as plain Node, outside Next.js, where src/lib/config.ts can't load,
// so it reads ANTHROPIC_API_KEY itself.
import { parseArgs } from "node:util";

import { createAnthropic } from "@ai-sdk/anthropic";

import { schemas, type DocumentType } from "../src/lib/document-model";
import { classify } from "../src/lib/documents";
import { extract, fromPath, type Source } from "../src/lib/extract";

const MODEL = "claude-haiku-5-5";

const isType = (name: string): name is DocumentType =>
  Object.hasOwn(schemas, name);

async function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: { as: { type: "string" } },
  });
  const [target, ...rest] = positionals;
  const kinds = Object.keys(schemas).join("|");
  if (!target || rest.length > 0) {
    throw new Error(`Usage: pnpm extract <file or url> [--as ${kinds}]`);
  }
  if (values.as !== undefined && !isType(values.as)) {
    throw new Error(`--as must be one of ${kinds}`);
  }
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) throw new Error("Add ANTHROPIC_API_KEY to .env.local.");

  const model = createAnthropic({ apiKey })(MODEL);
  const source: Source = /^https?:\/\//i.test(target)
    ? { kind: "url", url: target }
    : await fromPath(target);
  const type = values.as ?? (await classify(source, model));
  console.log(values.as ? type : `${type} (classified)`);

  const { data, confidence, review, attempts } = await extract(
    source,
    schemas[type],
    model,
  );
  console.log(JSON.stringify(data, null, 2));
  console.log("\nConfidence");
  for (const field of Object.keys(data)) {
    console.log(`  ${field}: ${confidence[field]?.toFixed(2) ?? "no score"}`);
  }
  console.log(`\nCheck: ${review.join(", ") || "nothing"}`);
  if (attempts > 1) console.log(`Took ${attempts} attempts`);
}

main().catch((error: unknown) => {
  console.error(
    `Error: ${error instanceof Error ? error.message : String(error)}`,
  );
  process.exitCode = 1;
});
