import { expect, test } from "vitest";

import { listDocuments, SECTIONS } from "./knowledge";

// Checks the documents themselves. listDocuments() throws on bad front matter.
const documents = await listDocuments();

test("the knowledge base holds 52 documents in 5 sections", () => {
  const counts = Object.fromEntries(
    SECTIONS.map((section) => [
      section,
      documents.filter((document) => document.section === section).length,
    ]),
  );
  expect(counts).toEqual({
    policies: 9,
    manuals: 12,
    it: 11,
    faq: 12,
    people: 8,
  });
  expect(documents).toHaveLength(52);
});

test.each(documents)("$path has 3 to 6 different headings", ({ body }) => {
  const headings = [...body.matchAll(/^## (.+)$/gm)].map((match) => match[1]);

  expect(headings.length).toBeGreaterThanOrEqual(3);
  expect(headings.length).toBeLessThanOrEqual(6);
  expect(new Set(headings).size).toBe(headings.length);
});
