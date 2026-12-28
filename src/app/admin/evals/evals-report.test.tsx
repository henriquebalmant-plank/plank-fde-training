import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test } from "vitest";

import { run } from "@/lib/fixtures/runs";
import type { Run, Scoreboard } from "@/lib/scoreboard";
import type { Failover } from "@/lib/tracing";

import { EvalsReport } from "./evals-report";
import { evalsView } from "./evals-view";
import { Sparkline } from "./sparkline";

const day = (date: number) => `2026-12-${date}T02:00:00.000Z`;

const render = (
  scoreboard: Partial<Scoreboard> = {},
  fallbacks: Failover[] = [],
) =>
  renderToStaticMarkup(
    <EvalsReport
      scoreboard={{ runs: [], frameworks: null, fleet: null, ...scoreboard }}
      fallbacks={fallbacks}
    />,
  );

describe("evalsView", () => {
  test("puts the newest run first and draws them oldest first", () => {
    const [chat] = evalsView([
      run({ at: day(28), mean: 0.84 }),
      run({ at: day(30), mean: 0.93 }),
      run({ at: day(29), mean: 0.85 }),
    ]);
    expect(chat.runs.map(({ score }) => score)).toEqual([
      "0.93",
      "0.85",
      "0.84",
    ]);
    expect(chat.means).toEqual([0.84, 0.85, 0.93]);
    expect(chat).toMatchObject({ score: "0.93", margin: "±0.04" });
    expect(chat.runs[0]).toMatchObject({
      time: "30 Dec 2026, 02:00 UTC",
      commit: "a41f0c2",
      answers: "70 (35 × 2)",
      spend: "$0.31",
    });
  });

  test("leaves out smoke runs, and tasks without a full run", () => {
    const view = evalsView([
      run({ at: day(30), smoke: true, mean: 0.5 }),
      run({ at: day(29) }),
      run({ task: "triage", smoke: true }),
    ]);
    expect(view).toHaveLength(1);
    expect(view[0].runs).toHaveLength(1);
    expect(view[0].score).toBe("0.93");
  });

  test.each<[string, Partial<Run>[], boolean]>([
    ["The first run.", [{}], false],
    [
      "Up 0.08 on the run before, more than the 0.06 that is noise.",
      [{ mean: 0.85 }, { mean: 0.93 }],
      false,
    ],
    [
      "Down 0.01 on the run before. Under 0.06 is noise.",
      [{ mean: 0.94 }, { mean: 0.93 }],
      false,
    ],
    [
      "No change. Under 0.06 is noise.",
      [{ mean: 0.93 }, { mean: 0.931 }],
      false,
    ],
    // Another route is another model: its runs say nothing about this one's.
    [
      "The first run on this route.",
      [{ route: "openai/small", mean: 0.8 }, {}],
      false,
    ],
    [
      "Up 0.08 on this route's previous run, more than the 0.06 that is noise.",
      [{ mean: 0.85 }, { route: "openai/small", mean: 0.99 }, {}],
      false,
    ],
    // The smaller run and the wider spread decide, as in the gate.
    [
      "Up 0.08 on the run before. Under 0.16 is noise.",
      [{ mean: 0.85, cases: 6, deviation: 0.2 }, {}],
      false,
    ],
    ["Below the gate.", [{ mean: 0.69 }], true],
    [
      "Below the gate, with 3 hard failures.",
      [{ mean: 0.62, hardFailures: ["a", "b", "c"] }],
      true,
    ],
    ["Fails the gate: 1 hard failure.", [{ hardFailures: ["a"] }], true],
  ])("says %s", (note, changes, failed) => {
    const runs = changes.map((change, index) =>
      run({ at: day(20 + index), ...change }),
    );
    expect(evalsView(runs)[0]).toMatchObject({ note, failed });
  });
});

describe("EvalsReport", () => {
  test("says how to record the first run, and leaves out missing files", () => {
    const html = render();
    expect(html).toContain("No runs recorded yet.");
    expect(html).toContain("pnpm eval --task all --record");
    expect(html).not.toContain("Agent frameworks");
    expect(html).not.toContain("Agent fleet");
    expect(html).not.toContain("<table");
  });

  test("names a run's hard failures", () => {
    const html = render({ runs: [run({ hardFailures: ["alarm-code"] })] });
    expect(html).toContain("Chat runs");
    expect(html).toContain("Failed: alarm-code");
    expect(html).toContain('dateTime="2026-12-30T18:12:00.000Z"');
  });

  test("shows the fallbacks, frameworks and fleet", () => {
    const html = render(
      {
        frameworks: [
          {
            name: "LangGraph.js",
            questions: 5,
            seconds: 10.1,
            toolCalls: 10,
            dollars: 0.00232,
          },
        ],
        fleet: {
          tasks: { merged: 49, total: 50 },
          mergesPerHour: 20.6,
          reverts: 1,
          secondSessions: 17,
          minutesToMerge: { median: 101, p90: 160 },
        },
      },
      [
        {
          name: "chat",
          from: "claude-haiku-5-5",
          to: "claude-sonnet-5-5",
          reason: "AI_APICallError 529",
          calls: 2,
        },
      ],
    );
    for (const text of [
      "AI_APICallError 529",
      "averaged over 5 questions",
      "$0.0023",
      "49 of 50",
      "20.6",
      "160 min",
    ]) {
      expect(html).toContain(text);
    }
  });
});

describe("Sparkline", () => {
  const draw = (...means: number[]) =>
    renderToStaticMarkup(<Sparkline label="Chat" means={means} />);

  test("reads out its values and the gate", () => {
    expect(draw(0.84, 0.93)).toContain(
      'aria-label="Chat, last 2 runs: 0.84, 0.93. The gate is 0.70."',
    );
    expect(draw(0.84)).toContain('aria-label="Chat, 1 run: 0.84.');
  });

  test("keeps its scale from 0.5 to 1, and widens it for a lower mean", () => {
    // The values of the approved design.
    expect(draw(0.84, 0.84, 0.85, 0.93)).toContain(
      'points="6,20.1 68,20.1 130,19.2 192,12.2"',
    );
    expect(draw(0.5, 1)).toContain('points="6,50 192,6"');
    expect(draw(0, 1)).toContain('points="6,50 192,6"');
  });
});
