import { expect, test } from "vitest";

import { chunksOf, listDocuments } from "../src/lib/knowledge";
import { QUESTIONS } from "./retrieval-questions";

test("there are 10 questions, and every source is a real section", async () => {
  const sections = (await listDocuments())
    .flatMap(chunksOf)
    .map(({ path, heading }) => `${path}#${heading}`);

  expect(new Set(QUESTIONS.map((q) => q.question)).size).toBe(10);
  for (const { sources } of QUESTIONS) {
    expect(sources.length).toBeGreaterThan(0);
    expect(sections).toEqual(expect.arrayContaining(sources));
  }
});
