// Reads the 18 sample documents in content/eval/documents and compares each
// one's kind and fields with expected.json. Prints a Markdown table. Run it
// with `pnpm extract:eval`, which is:
//   node --env-file-if-exists=.env.local --import tsx cli/extract-eval.ts
//
// It runs as plain Node, outside Next.js, where src/lib/config.ts can't load,
// so it reads ANTHROPIC_API_KEY itself. It needs Chrome, which prints the
// invoices to PDF and the other HTML documents to images.
import { readFile } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";

import { createAnthropic } from "@ai-sdk/anthropic";
import { wrapLanguageModel } from "ai";
import { chromium, type Page } from "playwright-core";

import { schemas, type DocumentType } from "../src/lib/document-model";
import { classify } from "../src/lib/documents";
import { extract, fromPath, type Source } from "../src/lib/extract";
import { costOf, type Usage } from "../src/lib/providers";
import { same } from "./same";

const MODEL = "claude-haiku-5-5";
const FOLDER = path.join(process.cwd(), "content", "eval", "documents");

type Expected = { kind: DocumentType; fields: Record<string, unknown> };

/** The document as a person would send it: a PDF, an image or plain text. */
async function render(file: string, kind: DocumentType, page: Page) {
  const location = path.join(FOLDER, file);
  if (!file.endsWith(".html")) return fromPath(location);
  await page.goto(pathToFileURL(location).href);
  return kind === "invoice"
    ? ({
        kind: "file",
        data: await page.pdf({ format: "Letter" }),
        mediaType: "application/pdf",
      } satisfies Source)
    : ({
        kind: "file",
        data: await page.screenshot({ fullPage: true }),
        mediaType: "image/png",
      } satisfies Source);
}

/** A value inside a table cell. */
const cell = (value: unknown) =>
  (JSON.stringify(value) ?? "nothing").replaceAll("|", "\\|");

const percent = (right: number, all: number) =>
  `${right}/${all} (${((100 * right) / all).toFixed(1)}%)`;

async function main() {
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) throw new Error("Add ANTHROPIC_API_KEY to .env.local.");

  const usage: Usage = { inputTokens: 0, outputTokens: 0 };
  // Counts the tokens of every call, since the functions return only records.
  const model = wrapLanguageModel({
    model: createAnthropic({ apiKey })(MODEL),
    middleware: {
      specificationVersion: "v4",
      async wrapGenerate({ doGenerate }) {
        const result = await doGenerate();
        usage.inputTokens += result.usage.inputTokens.total ?? 0;
        usage.outputTokens += result.usage.outputTokens.total ?? 0;
        return result;
      },
    },
  });

  const documents = Object.entries(
    JSON.parse(
      await readFile(path.join(FOLDER, "expected.json"), "utf8"),
    ) as Record<string, Expected>,
  );
  const kinds = { right: 0, all: 0 };
  const fields = { right: 0, all: 0 };

  const chrome = await chromium.launch({ channel: "chrome" });
  try {
    const page = await chrome.newPage({
      viewport: { width: 820, height: 600 },
    });
    console.log("| Document | Kind | Fields right | Attempts | Misses |");
    console.log("| --- | --- | --- | --- | --- |");
    for (const [file, expected] of documents) {
      const names = Object.keys(expected.fields);
      kinds.all += 1;
      fields.all += names.length;
      // A failure is printed in the row and counts as misses; the rest go on.
      const misses: string[] = [];
      let kind = "failed";
      let right = 0;
      let attempts = "failed";
      try {
        const source = await render(file, expected.kind, page);
        kind = await classify(source, model);
        if (kind === expected.kind) kinds.right += 1;
        else misses.push(`kind: expected ${expected.kind}`);
        // The expected kind's schema, so a wrong kind costs one miss, not all.
        const result = await extract(source, schemas[expected.kind], model);
        attempts = String(result.attempts);
        const data = result.data as Record<string, unknown>;
        for (const name of names) {
          if (same(expected.fields[name], data[name])) right += 1;
          else {
            misses.push(
              `${name}: expected ${cell(expected.fields[name])}, got ${cell(data[name])}`,
            );
          }
        }
      } catch (error) {
        misses.push(cell(error instanceof Error ? error.message : error));
        process.exitCode = 1;
      }
      fields.right += right;
      console.log(
        `| ${file} | ${kind} | ${right}/${names.length} | ${attempts} | ${misses.join("; ")} |`,
      );
    }
  } finally {
    await chrome.close();
  }

  console.log(`\nKinds right: ${percent(kinds.right, kinds.all)}`);
  console.log(`Fields right: ${percent(fields.right, fields.all)}`);
  const [input, output] = [usage.inputTokens, usage.outputTokens].map((n) =>
    n.toLocaleString("en-US"),
  );
  console.log(
    `${MODEL}: ${input} tokens in, ${output} out, $${costOf(MODEL, usage).toFixed(4)}`,
  );
}

main().catch((error: unknown) => {
  console.error(
    `Error: ${error instanceof Error ? error.message : String(error)}`,
  );
  process.exitCode = 1;
});
