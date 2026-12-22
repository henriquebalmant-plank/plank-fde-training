import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { expect, test } from "vitest";

import { schemas, type DocumentType } from "./document-model";

const FOLDER = path.join(process.cwd(), "content", "eval", "documents");

type Expected = { kind: DocumentType; fields: Record<string, unknown> };
const expected: Record<string, Expected> = JSON.parse(
  readFileSync(path.join(FOLDER, "expected.json"), "utf8"),
);

test("expected.json covers exactly the 18 documents in the folder", () => {
  const files = readdirSync(FOLDER).filter((name) => name !== "expected.json");
  expect(files).toHaveLength(18);
  expect(Object.keys(expected).sort()).toEqual(files.sort());
});

test.each(Object.entries(expected))(
  "%s expects a known kind and known fields",
  (_file, { kind, fields }) => {
    expect(Object.keys(schemas)).toContain(kind);
    expect(Object.keys(fields).length).toBeGreaterThan(0);
    expect(Object.keys(schemas[kind].shape)).toEqual(
      expect.arrayContaining(Object.keys(fields)),
    );
  },
);
