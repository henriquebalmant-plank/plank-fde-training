import { describe, expect, test } from "vitest";

import type { TraceSummary } from "@/lib/tracing";

import {
  formatLatency,
  formatSpend,
  shortTenant,
  tracesView,
} from "./trace-view";

const VISITOR = "3f9a21c7-5b1e-4c7d-9a43-0c2f6d8e1b75";

const call: TraceSummary["latest"][number] = {
  id: "7",
  at: new Date("2026-12-23T10:42:07Z"),
  tenant: VISITOR,
  name: "chat",
  prompt: "workbot/system@2",
  model: "claude-haiku-5-5",
  input: 2140,
  output: 118,
  cached: 1480,
  dollars: 0.0001398,
  ms: 1312,
  ok: true,
  error: null,
};

const summary: TraceSummary = {
  calls: 1096,
  errors: 1,
  dollars: 0.0141,
  cached: 61_300,
  p50: 1200,
  p95: 4800,
  tenants: [
    { tenant: "terminal", calls: 22, dollars: 0.0041 },
    { tenant: VISITOR, calls: 19, dollars: 0.0027 },
  ],
  prompts: [
    {
      prompt: "workbot/system@2",
      calls: 12,
      dollars: 0.0017,
      p50: 1500,
      p95: null,
    },
  ],
  latest: [
    call,
    {
      ...call,
      id: "6",
      tenant: "admin",
      name: "investigate",
      input: 0,
      output: 0,
      cached: 0,
      dollars: 0,
      ms: null,
      ok: false,
      error: "AI_APICallError 529",
    },
  ],
};

describe("tracesView", () => {
  test("never holds a whole visitor id", () => {
    const view = JSON.stringify(tracesView(summary));

    expect(view).toContain("3f9a21c7");
    expect(view).not.toContain(VISITOR);
    // Nor anything past the first 8 characters.
    expect(view).not.toContain("3f9a21c7-");
  });

  test("names a visitor in the tenants and leaves the others whole", () => {
    expect(tracesView(summary)?.tenants).toEqual([
      { tenant: "terminal", calls: "22", spend: "$0.0041" },
      { tenant: "Visitor 3f9a21c7", calls: "19", spend: "$0.0027" },
    ]);
  });

  test("lists the totals in the page's order", () => {
    expect(tracesView(summary)?.totals.map(({ value }) => value)).toEqual([
      "$0.0141",
      "1,096",
      "1",
      "61,300",
      "1.2 s",
      "4.8 s",
    ]);
  });

  test("shows each prompt version's spend and latency", () => {
    expect(tracesView(summary)?.prompts).toEqual([
      {
        prompt: "workbot/system@2",
        calls: "12",
        spend: "$0.0017",
        p50: "1.5 s",
        p95: "n/a",
      },
    ]);
  });

  test("shows a call's tokens, spend and time", () => {
    expect(tracesView(summary)?.latest[0]).toEqual({
      id: "7",
      name: "chat",
      model: "claude-haiku-5-5",
      at: "2026-12-23T10:42:07.000Z",
      time: "10:42:07 UTC",
      failure: null,
      tenant: "3f9a21c7",
      input: "2,140",
      cached: "1,480",
      output: "118",
      spend: "$0.00014",
      latency: "1.3 s",
    });
  });

  test("shows why a call failed", () => {
    expect(tracesView(summary)?.latest[1]).toMatchObject({
      failure: "AI_APICallError 529",
      tenant: "admin",
      spend: "$0",
      latency: "n/a",
    });
  });

  test("is null when no call was made", () => {
    expect(
      tracesView({
        calls: 0,
        errors: 0,
        dollars: 0,
        cached: 0,
        p50: null,
        p95: null,
        tenants: [],
        prompts: [],
        latest: [],
      }),
    ).toBeNull();
  });
});

test("shortTenant shortens only a visitor id", () => {
  expect(shortTenant(VISITOR)).toBe("3f9a21c7");
  expect(shortTenant("anonymous")).toBe("anonymous");
});

test.each([
  [0, "$0"],
  [0.00000001, "<$0.0001"],
  [0.0027, "$0.0027"],
  [0.0312, "$0.0312"],
  [1234.5, "$1,234.50"],
])("formatSpend(%d) with 4 decimals is %s", (dollars, text) => {
  expect(formatSpend(dollars, 4)).toBe(text);
});

test.each([
  [null, "n/a"],
  [12, "<0.1 s"],
  [700, "0.7 s"],
  [4810, "4.8 s"],
])("formatLatency(%s) is %s", (ms, text) => {
  expect(formatLatency(ms)).toBe(text);
});
