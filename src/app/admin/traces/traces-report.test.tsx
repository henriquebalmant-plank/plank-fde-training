import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test } from "vitest";

import type { TraceSummary } from "@/lib/tracing";

import { TracesReport } from "./traces-report";

const VISITOR = "3f9a21c7-5b1e-4c7d-9a43-0c2f6d8e1b75";

const empty: TraceSummary = {
  calls: 0,
  errors: 0,
  dollars: 0,
  cached: 0,
  p50: null,
  p95: null,
  callers: [],
  prompts: [],
  latest: [],
};

const summary: TraceSummary = {
  ...empty,
  calls: 1,
  errors: 1,
  dollars: 0.00014,
  cached: 1480,
  p50: 1312,
  p95: 1312,
  callers: [{ caller: VISITOR, calls: 1, dollars: 0.00014 }],
  prompts: [
    {
      prompt: "workbot/system@2",
      calls: 1,
      dollars: 0.00014,
      p50: 1312,
      p95: 1312,
    },
  ],
  latest: [
    {
      id: "7",
      at: new Date("2026-12-23T10:42:07Z"),
      caller: VISITOR,
      name: "chat",
      prompt: "workbot/system@2",
      model: "claude-haiku-5-5",
      input: 2140,
      output: 118,
      cached: 1480,
      dollars: 0.00014,
      ms: 1312,
      ok: false,
      error: "AI_APICallError 529",
    },
  ],
};

const render = (value: TraceSummary) =>
  renderToStaticMarkup(<TracesReport summary={value} />);

describe("TracesReport", () => {
  test("says when there were no calls", () => {
    const html = render(empty);

    expect(html).toContain("No model calls in the last 24 hours.");
    expect(html).not.toContain("<table");
  });

  test("puts no whole visitor id in the page", () => {
    const html = render(summary);

    expect(html).toContain("Visitor 3f9a21c7");
    expect(html).not.toContain("3f9a21c7-");
  });

  test("shows a call's cached tokens, spend and failure", () => {
    const html = render(summary);

    expect(html).toContain("1,480");
    expect(html).toContain("$0.00014");
    expect(html).toContain("Failed: AI_APICallError 529");
    expect(html).toContain('dateTime="2026-12-23T10:42:07.000Z"');
  });

  test("names each table by its heading", () => {
    const html = render(summary);

    for (const id of ["callers", "prompts", "latest"]) {
      expect(html).toMatch(
        new RegExp(`<table\\b[^>]*\\saria-labelledby="${id}"`),
      );
      expect(html).toMatch(new RegExp(`<h2\\b[^>]*\\sid="${id}"`));
    }
  });

  test("gives every column and row a header", () => {
    const headers = render(summary).match(/<th\b[^>]*>/g) ?? [];

    expect(headers.length).toBeGreaterThan(0);
    for (const header of headers) {
      expect(header).toMatch(/\sscope="(col|row)"/);
    }
  });

  test("lists each prompt version, and leaves the table out without any", () => {
    expect(render(summary)).toContain("workbot/system@2");
    expect(render({ ...summary, prompts: [] })).not.toContain(
      "Prompt versions",
    );
  });
});
