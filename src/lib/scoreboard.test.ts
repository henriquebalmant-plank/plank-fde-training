import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { describe, expect, test } from "vitest";

import { Run } from "./eval-suite";
import { run } from "./fixtures/runs";
import {
  margin,
  parseFrameworks,
  parseScoreboard,
  readScoreboard,
} from "./scoreboard";

describe("parseScoreboard", () => {
  test("reads a run per line and skips empty lines", () => {
    const runs = [run(), run({ task: "triage", smoke: true })];
    const text = runs.map((each) => JSON.stringify(each)).join("\n\n");
    expect(parseScoreboard(`${text}\n`)).toEqual(runs);
    expect(parseScoreboard("")).toEqual([]);
  });

  test("takes the lines that pnpm eval writes, and no others", () => {
    expect(Run.parse(run())).toEqual(run());
    const more = { ...run(), extra: 1 };
    expect(Run.safeParse(more).success).toBe(false);
    expect(() => parseScoreboard(JSON.stringify(more))).toThrow("extra");
  });

  test.each([
    ["{", "Line 3 of the scoreboard is not JSON"],
    [JSON.stringify({ ...run(), mean: 1.2 }), "Line 3 of the scoreboard is"],
    [JSON.stringify({ ...run(), task: "judge" }), "task"],
  ])("names the line that is wrong: %s", (line, message) => {
    const text = [JSON.stringify(run()), "", line].join("\n");
    expect(() => parseScoreboard(text)).toThrow(message);
  });
});

test("the margin is 1.96 standard errors over every answer", () => {
  expect(margin(run({ deviation: 0.2, cases: 50, runs: 2 }))).toBeCloseTo(
    0.0392,
    10,
  );
});

describe("parseFrameworks", () => {
  test("averages the 5 runs of each framework in docs/frameworks.md", async () => {
    const { frameworks } = await readScoreboard();
    expect(frameworks).toEqual([
      {
        name: "LangGraph.js",
        questions: 5,
        seconds: expect.closeTo(10.1),
        toolCalls: 10,
        dollars: expect.closeTo(0.00232, 6),
      },
      {
        name: "Claude Agent SDK",
        questions: 5,
        seconds: expect.closeTo(9.46),
        toolCalls: expect.closeTo(8.4),
        dollars: expect.closeTo(0.00166, 6),
      },
      {
        name: "OpenAI Agents SDK",
        questions: 5,
        seconds: expect.closeTo(8.6),
        toolCalls: expect.closeTo(7.8),
        dollars: expect.closeTo(0.00212, 6),
      },
    ]);
  });

  test("says what the file lacks", () => {
    expect(() => parseFrameworks("# Nothing")).toThrow("Topic column");
    expect(() =>
      parseFrameworks(
        "| Framework | Topic | Seconds |\n| - | - | - |\n| claude | a | |",
      ),
    ).toThrow("claude has no number in Seconds");
  });
});

test("readScoreboard takes missing files as no runs, frameworks or fleet", async () => {
  const root = mkdtempSync(path.join(tmpdir(), "scoreboard-"));
  try {
    expect(await readScoreboard(root)).toEqual({
      runs: [],
      frameworks: null,
      fleet: null,
    });
    mkdirSync(path.join(root, "content", "eval"), { recursive: true });
    writeFileSync(path.join(root, "content", "eval", "fleet.json"), "{}");
    await expect(readScoreboard(root)).rejects.toThrow("tasks");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
