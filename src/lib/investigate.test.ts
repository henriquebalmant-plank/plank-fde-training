import path from "node:path";

import { MockLanguageModelV4 } from "ai/test";
import { describe, expect, test, vi } from "vitest";

import { investigate, type InvestigateOptions } from "./investigate";
import { fsPolicySource } from "./policy-files";
import type { ToolCall } from "./providers";

type Reply = Awaited<ReturnType<MockLanguageModelV4["doGenerate"]>>;

const policies = fsPolicySource(
  path.join(process.cwd(), "content", "policies"),
);
const question = "Can a support agent approve a $250 refund alone?";

const usage: Reply["usage"] = {
  inputTokens: { total: 10, noCache: 10, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: 5, text: 5, reasoning: 0 },
};

/** A reply that writes one sentence, then calls one tool. */
const call = (toolName: string, input: unknown): Reply => ({
  content: [
    { type: "text", text: `Calling ${toolName}.` },
    {
      type: "tool-call",
      toolCallId: `call-${toolName}`,
      toolName,
      input: JSON.stringify(input),
    },
  ],
  finishReason: { unified: "tool-calls", raw: undefined },
  usage,
  warnings: [],
});

const answer = (text: string): Reply => ({
  content: [{ type: "text", text }],
  finishReason: { unified: "stop", raw: undefined },
  usage,
  warnings: [],
});

/** A model that gives these replies in order, and fails if asked for more. */
function scripted(...replies: Reply[]) {
  let n = 0;
  return new MockLanguageModelV4({
    modelId: "claude-haiku-5-5",
    doGenerate: async () => {
      const next = replies[n++];
      if (!next) throw new Error("The script has no more replies");
      return next;
    },
  });
}

/** Runs the question on scripted replies; returns the calls and the model. */
async function run(
  replies: Reply[],
  options: Partial<InvestigateOptions> = {},
) {
  const model = scripted(...replies);
  const calls: ToolCall[] = [];
  const result = await investigate(question, {
    model,
    policies,
    on: { tool: (c) => calls.push(c) },
    ...options,
  });
  return { result, calls, model };
}

const offered = (model: MockLanguageModelV4) =>
  model.doGenerateCalls[0].tools?.map((t) => t.name);

const limit = {
  fact: "Up to $200 per refund without approval",
  source: "refunds policy",
};
const report =
  "No. Above $200, a support lead approves the refund (refunds policy).";

describe("investigate", () => {
  test("searches, reads, saves a finding and returns the report", async () => {
    const { result, calls } = await run([
      call("search_knowledge_base", { question }),
      call("read_policy", { slug: "refunds" }),
      call("save_finding", limit),
      call("write_report", { report }),
    ]);

    expect(result).toEqual({ report, findings: [limit], stopped: "answered" });
    expect(calls.map((c) => [c.name, c.failed])).toEqual([
      ["search_knowledge_base", false],
      ["read_policy", false],
      ["save_finding", false],
      ["write_report", false],
    ]);
    expect(calls[0].result).toMatch(/^refunds: Refunds\n/);
    expect(calls[0].result).toContain("Above $200, a support lead approves");
    expect(calls[1].result).toMatch(/^# Refunds\n\n## Who can refund/);
  });

  test("returns the saved findings when a limit cuts the run off", async () => {
    const { result } = await run(
      [
        call("read_policy", { slug: "refunds" }),
        call("save_finding", limit),
        call("write_report", { report }),
      ],
      { limits: { steps: 2 } },
    );

    expect(result).toEqual({
      stopped: "steps",
      findings: [limit],
      report:
        "The investigation stopped (steps) before a report was written.\n\n" +
        "Findings so far:\n" +
        "- Up to $200 per refund without approval (refunds policy)",
    });
  });

  test("names the cost limit when that is what stopped the run", async () => {
    const { result } = await run([call("save_finding", limit)], {
      limits: { dollars: 0.000001 },
    });
    expect(result).toMatchObject({ stopped: "dollars", findings: [limit] });
    expect(result.report).toContain("stopped (dollars) before a report");
    expect(result.report).toContain(limit.fact);
  });

  test("says so when a cut-off run saved nothing", async () => {
    const { result } = await run([call("read_policy", { slug: "refunds" })], {
      limits: { steps: 1 },
    });
    expect(result.findings).toEqual([]);
    expect(result.report).toBe(
      "The investigation stopped (steps) before a report was written.\n\nNo findings were saved.",
    );
  });

  test("continues after an unknown policy, naming the ones that exist", async () => {
    const { result, calls } = await run([
      call("read_policy", { slug: "returns" }),
      call("write_report", { report }),
    ]);
    expect(calls[0].failed).toBe(true);
    expect(calls[0].result).toMatch(
      /There is no policy "returns"\. Use one of: .*\brefunds\b/,
    );
    expect(result).toMatchObject({ report, stopped: "answered" });
  });

  test("names the policies when a search matches none", async () => {
    const { calls } = await run([
      call("search_knowledge_base", { question: "xylophone" }),
      call("write_report", { report }),
    ]);
    expect(calls[0].failed).toBe(false);
    expect(calls[0].result).toMatch(
      /^No policy matches "xylophone"\. Policies you can read: .*\brefunds\b/,
    );
  });

  test("takes a plain text answer as the report", async () => {
    const { result } = await run([call("save_finding", limit), answer(report)]);
    expect(result).toEqual({ report, findings: [limit], stopped: "answered" });
  });

  test("keeps the findings when the model ends with an empty answer", async () => {
    const { result } = await run([call("save_finding", limit), answer("")]);
    expect(result.report).toContain("(answered) before a report was written");
    expect(result.report).toContain(limit.fact);
  });

  test("offers the web tools only with a Brave key", async () => {
    const own = [
      "search_knowledge_base",
      "read_policy",
      "save_finding",
      "write_report",
    ];
    const without = await run([answer(report)]);
    expect(offered(without.model)?.sort()).toEqual([...own].sort());

    const withKey = await run([answer(report)], { braveKey: "test-key" });
    expect(offered(withKey.model)?.sort()).toEqual(
      [...own, "web_search", "read_url"].sort(),
    );
  });

  test("searches the web with the key and the given fetch", async () => {
    const fetch = vi.fn<typeof globalThis.fetch>(async () =>
      Response.json({
        web: {
          results: [
            {
              title: "Refund law",
              url: "https://example.com/law",
              description: "Rules.",
            },
          ],
        },
      }),
    );
    const { calls } = await run(
      [
        call("web_search", { query: "refund law" }),
        call("write_report", { report }),
      ],
      { braveKey: "test-key", fetch },
    );
    expect(fetch).toHaveBeenCalledOnce();
    expect(calls[0].failed).toBe(false);
    expect(calls[0].result).toContain("https://example.com/law");
  });

  test("keeps each run's findings apart", async () => {
    const other = { fact: "Book economy", source: "travel policy" };
    const [first, second] = await Promise.all([
      run([call("save_finding", limit), call("write_report", { report })]),
      run([call("save_finding", other), call("write_report", { report })]),
    ]);
    expect(first.result.findings).toEqual([limit]);
    expect(second.result.findings).toEqual([other]);
  });
});
