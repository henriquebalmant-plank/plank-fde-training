import { readdirSync } from "node:fs";
import path from "node:path";

import { MockLanguageModelV4 } from "ai/test";
import type { Page } from "playwright-core";
import { describe, expect, test } from "vitest";

import { schemas } from "./document-model";
import {
  documentScore,
  expectedDocuments,
  readDocument,
  tableRow,
  type DocumentResult,
  type Expected,
} from "./eval-documents";

const FOLDER = path.join(process.cwd(), "content", "eval", "documents");

const documents = await expectedDocuments();
const expected = Object.fromEntries(documents);

test("expected.json covers exactly the 30 documents in the folder, with 4 in the smoke set", () => {
  const files = readdirSync(FOLDER).filter((name) => name !== "expected.json");
  expect(files).toHaveLength(30);
  expect(Object.keys(expected).sort()).toEqual(files.sort());
  expect(documents.filter(([, { smoke }]) => smoke)).toHaveLength(4);
});

test.each(documents)(
  "%s expects a known kind and known fields",
  (_file, { kind, fields }) => {
    expect(Object.keys(schemas)).toContain(kind);
    expect(Object.keys(fields).length).toBeGreaterThan(0);
    expect(Object.keys(schemas[kind].shape)).toEqual(
      expect.arrayContaining(Object.keys(fields)),
    );
  },
);

describe("readDocument", () => {
  const FILE = "email-1.txt";
  // Text documents never touch the page.
  const page = {} as Page;

  /** A model that gives these records, one per call. */
  const replying = (...records: unknown[]) =>
    new MockLanguageModelV4({
      doGenerate: records.map((data) => ({
        content: [
          { type: "text", text: JSON.stringify({ data, confidence: [] }) },
        ],
        finishReason: { unified: "stop", raw: undefined },
        usage: {
          inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 },
          outputTokens: { total: 1, text: 1, reasoning: 0 },
        },
        warnings: [],
      })),
    });

  const email = {
    from: "Ana | Sales",
    to: null,
    subject: "Late order",
    intent: "complaint",
    urgency: "high",
    actions: [],
  };
  const wanted: Expected = {
    kind: "email",
    fields: { from: "Ana", subject: "Late order" },
    source: "golden",
    smoke: false,
  };

  test("gives the kind, the fields right and the attempts", async () => {
    const model = replying({ type: "email" }, email);
    const result = await readDocument(FILE, wanted, page, model);

    expect(result).toEqual({
      kind: "email",
      right: 2,
      fields: 2,
      attempts: 1,
      misses: [],
    });
    expect(tableRow(FILE, result)).toBe("| email-1.txt | email | 2/2 | 1 |  |");
    expect(documentScore(wanted, result)).toBe(1);
  });

  test("lists a wrong kind and a wrong field, with the pipes escaped", async () => {
    const model = replying({ type: "letter" }, email);
    const other = { ...wanted, fields: { from: "Ben", subject: "Late order" } };
    const result = await readDocument(FILE, other, page, model);

    expect(tableRow(FILE, result)).toBe(
      '| email-1.txt | letter | 1/2 | 1 | kind: expected email; from: expected "Ben", got "Ana \\| Sales" |',
    );
    expect(result.failure).toBeUndefined();
  });

  test("keeps the kind when the extraction fails", async () => {
    let calls = 0;
    const good = replying({ type: "email" });
    const model = new MockLanguageModelV4({
      doGenerate: async (options) => {
        if (calls++ > 0) throw new Error("No more calls");
        return good.doGenerate(options);
      },
    });
    const result = await readDocument(FILE, wanted, page, model);

    expect(tableRow(FILE, result)).toBe(
      '| email-1.txt | email | 0/2 | failed | "No more calls" |',
    );
    expect(result.failure).toEqual({ error: new Error("No more calls") });
  });

  test("says failed when there is no kind either", async () => {
    const model = new MockLanguageModelV4({
      doGenerate: async () => {
        throw new Error("Down");
      },
    });
    const result = await readDocument(FILE, wanted, page, model);
    expect(tableRow(FILE, result)).toBe(
      '| email-1.txt | failed | 0/2 | failed | "Down" |',
    );
  });
});

test("documentScore is the share of the fields right, and 0 for a wrong kind", () => {
  const wanted: Expected = {
    kind: "email",
    fields: { from: "Ana", to: "Ben" },
    source: "golden",
    smoke: false,
  };
  const result: DocumentResult = {
    kind: "email",
    right: 1,
    fields: 2,
    attempts: 1,
    misses: [],
  };
  expect(documentScore(wanted, result)).toBe(0.5);
  expect(documentScore(wanted, { ...result, kind: "letter" })).toBe(0);
});
