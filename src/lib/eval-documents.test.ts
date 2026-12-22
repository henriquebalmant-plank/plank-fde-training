import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { expect, test } from "vitest";

const FOLDER = path.join(process.cwd(), "content", "eval", "documents");

// The top-level fields of each kind of document.
const FIELDS: Record<string, string[]> = {
  invoice: [
    "vendor",
    "number",
    "date",
    "dueDate",
    "currency",
    "lines",
    "subtotal",
    "tax",
    "total",
    "terms",
  ],
  email: ["from", "to", "subject", "intent", "actions", "urgency"],
  letter: ["from", "to", "date", "subject", "summary", "fields", "requested"],
  job: [
    "title",
    "company",
    "location",
    "salary",
    "requirements",
    "responsibilities",
    "workplace",
  ],
};

type Expected = { kind: string; fields: Record<string, unknown> };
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
    expect(Object.keys(FIELDS)).toContain(kind);
    expect(Object.keys(fields).length).toBeGreaterThan(0);
    expect(FIELDS[kind]).toEqual(expect.arrayContaining(Object.keys(fields)));
  },
);
