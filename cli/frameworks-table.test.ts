import { expect, test } from "vitest";

import {
  HEADER,
  row,
  totals,
  type Framework,
  type Run,
} from "./frameworks-table";

function run(
  framework: Framework,
  topic: string,
  ms: number,
  dollars: number,
): Run {
  return {
    framework,
    topic,
    result: {
      report: "A report",
      findings: [
        { fact: "a", source: "A" },
        { fact: "b", source: "B" },
      ],
      toolCalls: 7,
      usage: { inputTokens: 12345, outputTokens: 678, cachedTokens: 1000 },
      dollars,
      ms,
    },
  };
}

test("the header is the one the scoreboard reads", () => {
  expect(HEADER.split("\n")[0]).toBe(
    "| Framework | Topic | Seconds | Tool calls | Input tokens | Output tokens | Dollars | Findings |",
  );
});

test("a row has seconds with 1 decimal, dollars with 4, and plain numbers", () => {
  expect(row(run("langgraph", "refunds", 9_960, 0.0015734))).toBe(
    "| langgraph | refunds | 10.0 | 7 | 12345 | 678 | 0.0016 | 2 |",
  );
});

test("each framework that ran gets one total, in the fixed order", () => {
  const runs = [
    run("openai", "refunds", 1_000, 0.001),
    run("langgraph", "refunds", 1_040, 0.00004),
    run("langgraph", "shipping", 1_040, 0.00004),
  ];
  expect(totals(runs)).toEqual([
    // The exact values are summed: 2.08 s and $0.00008.
    "| langgraph | total | 2.1 | 14 | 24690 | 1356 | 0.0001 | 4 |",
    "| openai | total | 1.0 | 7 | 12345 | 678 | 0.0010 | 2 |",
  ]);
  expect(totals([])).toEqual([]);
});
