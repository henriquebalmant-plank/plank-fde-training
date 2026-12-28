// The document eval: reads the 18 sample documents in content/eval/documents
// and compares each one's kind and fields with expected.json. Loaded by
// terminal scripts as plain Node, so it imports neither `server-only` nor
// `@/lib/config`; the model comes in as a parameter. It needs Chrome, which
// prints the invoices to PDF and the other HTML documents to images.
import { readFile } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";

import type { LanguageModel } from "ai";
import { chromium, type Page } from "playwright-core";
import { z } from "zod";

import { schemas, type DocumentType } from "./document-model";
import { classify } from "./documents";
import { caseFields } from "./eval";
import { extract, fromPath, type Source } from "./extract";
import { same } from "./same";

const FOLDER = path.join(process.cwd(), "content", "eval", "documents");

export const Expected = z.strictObject({
  kind: z.enum(Object.keys(schemas) as DocumentType[]),
  fields: z.record(z.string(), z.unknown()),
  ...caseFields,
});
export type Expected = z.infer<typeof Expected>;

export type DocumentResult = {
  /** The kind the model chose; null when it failed before choosing one. */
  kind: DocumentType | null;
  /** How many of the expected fields are right. */
  right: number;
  /** How many fields are expected. */
  fields: number;
  /** Model calls for the extraction; null when it failed. */
  attempts: number | null;
  /** What went wrong, ready for a table cell. */
  misses: string[];
  /** Set when the document could not be read to the end. */
  failure?: { error: unknown };
};

/** Each document's file name with its right kind and fields. */
export async function expectedDocuments(): Promise<[string, Expected][]> {
  const text = await readFile(path.join(FOLDER, "expected.json"), "utf8");
  return Object.entries(z.record(z.string(), Expected).parse(JSON.parse(text)));
}

/**
 * Runs fn with a page of the installed Chrome, and closes Chrome after it. The
 * page's context can open more pages of the same size.
 */
export async function withPage<T>(fn: (page: Page) => Promise<T>): Promise<T> {
  const chrome = await chromium.launch({ channel: "chrome" });
  try {
    const context = await chrome.newContext({
      viewport: { width: 820, height: 600 },
    });
    return await fn(await context.newPage());
  } finally {
    await chrome.close();
  }
}

/** The document as a person would send it: a PDF, an image or plain text. */
async function render(
  file: string,
  kind: DocumentType,
  page: Page,
): Promise<Source> {
  const location = path.join(FOLDER, file);
  if (!file.endsWith(".html")) return fromPath(location);
  await page.goto(pathToFileURL(location).href);
  return kind === "invoice"
    ? {
        kind: "file",
        data: await page.pdf({ format: "Letter" }),
        mediaType: "application/pdf",
      }
    : {
        kind: "file",
        data: await page.screenshot({ fullPage: true }),
        mediaType: "image/png",
      };
}

/** A value inside a table cell. */
const cell = (value: unknown) =>
  (JSON.stringify(value) ?? "nothing").replaceAll("|", "\\|");

/**
 * Classifies and extracts one document and compares the result. It never
 * throws: a failure is in the result, with what was known before it.
 */
export async function readDocument(
  file: string,
  expected: Expected,
  page: Page,
  model: LanguageModel,
): Promise<DocumentResult> {
  const names = Object.keys(expected.fields);
  const result: DocumentResult = {
    kind: null,
    right: 0,
    fields: names.length,
    attempts: null,
    misses: [],
  };
  try {
    const source = await render(file, expected.kind, page);
    result.kind = await classify(source, model);
    if (result.kind !== expected.kind) {
      result.misses.push(`kind: expected ${expected.kind}`);
    }
    // The expected kind's schema, so a wrong kind costs one miss, not all.
    const { data, attempts } = await extract(
      source,
      schemas[expected.kind],
      model,
    );
    result.attempts = attempts;
    const record = data as Record<string, unknown>;
    for (const name of names) {
      if (same(expected.fields[name], record[name])) result.right += 1;
      else {
        result.misses.push(
          `${name}: expected ${cell(expected.fields[name])}, got ${cell(record[name])}`,
        );
      }
    }
  } catch (error) {
    result.misses.push(cell(error instanceof Error ? error.message : error));
    result.failure = { error };
  }
  return result;
}

/** The document's row in the table of `pnpm extract:eval`. */
export function tableRow(file: string, result: DocumentResult): string {
  const { kind, right, fields, attempts, misses } = result;
  return `| ${file} | ${kind ?? "failed"} | ${right}/${fields} | ${attempts ?? "failed"} | ${misses.join("; ")} |`;
}

/**
 * The share of the expected fields that are right, from 0 to 1. A wrong kind
 * scores 0, because WorkBot would have read the document with the wrong schema.
 */
export function documentScore(
  expected: Expected,
  result: DocumentResult,
): number {
  return result.kind === expected.kind ? result.right / result.fields : 0;
}
