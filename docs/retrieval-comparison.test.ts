import { readFile } from "node:fs/promises";

import { expect, test } from "vitest";

import { QUESTIONS } from "../cli/retrieval-questions";
import { chunksOf, listDocuments } from "../src/lib/knowledge";

const document = await readFile(
  new URL("./retrieval-comparison.md", import.meta.url),
  "utf8",
);

/** The rows of the table under "## Results", each cell keyed by its column. */
function results(): Record<string, string>[] {
  const [, after = ""] = document.split(/^## Results$/m);
  const [section] = after.split(/^## /m);
  const [header, , ...rows] = section
    .split("\n")
    .filter((line) => line.startsWith("|"))
    .map((line) =>
      line
        .split("|")
        .slice(1, -1)
        .map((cell) => cell.trim()),
    );
  return rows.map((row) =>
    Object.fromEntries(header.map((column, i) => [column, row[i]])),
  );
}

const isTotal = (row: Record<string, string>) => row.Question === "**Total**";

test("asks the same 10 questions as the script", () => {
  const questions = results()
    .filter((row) => !isTotal(row))
    .map((row) => row.Question);

  expect(questions).toEqual(QUESTIONS.map(({ question }) => question));
});

test("cites only sections that exist", async () => {
  const sections = (await listDocuments())
    .flatMap(chunksOf)
    .map(({ path, heading }) => `${path}#${heading}`);
  // Every span in backticks, then those with a "#": matching only the latter
  // could pair one span's closing backtick with the next one's opening.
  const cited = [...document.matchAll(/`([^`\n]+)`/g)]
    .map(([, span]) => span)
    .filter((span) => span.includes("#"));

  expect(cited).not.toEqual([]);
  expect(cited.filter((section) => !sections.includes(section))).toEqual([]);
});

test("adds up its score totals", () => {
  const rows = results();
  const total = rows.find(isTotal);
  const marked = rows.filter((row) => !isTotal(row));

  for (const column of ["Top 5", "Agent"]) {
    const correct = marked.filter((row) => row[column] === "Correct").length;

    expect(total?.[column], column).toBe(`**${correct} of ${marked.length}**`);
  }
});

test("adds up its token totals", () => {
  const rows = results();
  const total = rows.find(isTotal);
  // A cell is "in / out", such as "18,664 / 1,199".
  const tokens = (cell: string) =>
    cell.split("/").map((count) => Number(count.replaceAll(",", "")));

  for (const column of ["Top 5 tokens", "Agent tokens"]) {
    const sum = rows
      .filter((row) => !isTotal(row))
      .map((row) => tokens(row[column]))
      .reduce(([a, b], [input, output]) => [a + input, b + output], [0, 0]);

    expect(tokens(total?.[column] ?? ""), column).toEqual(sum);
  }
});
