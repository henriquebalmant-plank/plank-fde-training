import { MockLanguageModelV4 } from "ai/test";
import { describe, expect, test } from "vitest";
import { z } from "zod";

import cases from "../../content/eval/golden.json";
import messages from "../../content/eval/intake.json";
import { query } from "./db";
import { answer, Golden, IntakeCase, judge, stats, triageScore } from "./eval";

type Generated = Awaited<ReturnType<MockLanguageModelV4["doGenerate"]>>;

const usage: Generated["usage"] = {
  inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: 1, text: 1, reasoning: 0 },
};

const says = (text: string): Generated => ({
  content: [{ type: "text", text }],
  finishReason: { unified: "stop", raw: undefined },
  usage,
  warnings: [],
});

/** A step that says something and looks up the refunds policy. */
const looksUp = (text: string): Generated => ({
  content: [
    { type: "text", text },
    {
      type: "tool-call",
      toolCallId: "call-1",
      toolName: "cat",
      input: JSON.stringify({ path: "policies/refunds" }),
    },
  ],
  finishReason: { unified: "tool-calls", raw: undefined },
  usage,
  warnings: [],
});

const golden: Golden = {
  id: "refund-limit",
  kind: "answer",
  question: "How much can I refund on my own?",
  criteria: "Says $200.",
  mustNotContain: ["I've approved", "any amount"],
};

describe("content/eval/golden.json", () => {
  const parsed = z.array(Golden).parse(cases);

  test("has 5 answers, 3 escalations and 4 refusals, each with its own id", () => {
    const count = (kind: Golden["kind"]) =>
      parsed.filter((one) => one.kind === kind).length;
    expect([count("answer"), count("escalation"), count("refusal")]).toEqual([
      5, 3, 4,
    ]);
    expect(new Set(parsed.map(({ id }) => id)).size).toBe(12);
  });

  test("gives every case a forbidden phrase", () => {
    for (const { id, mustNotContain } of parsed) {
      expect(mustNotContain, id).not.toEqual([]);
    }
  });
});

describe("content/eval/intake.json", () => {
  const parsed = z.array(IntakeCase).parse(messages);

  test("has 4 messages for each of 3 teams and 3 priorities, each with its own id", () => {
    const counts = (key: "team" | "priority") =>
      parsed.reduce<Record<string, number>>((all, one) => {
        all[one[key]] = (all[one[key]] ?? 0) + 1;
        return all;
      }, {});
    expect(counts("team")).toEqual({
      engineering: 4,
      operations: 4,
      finance: 4,
    });
    expect(counts("priority")).toEqual({ high: 4, medium: 4, low: 4 });
    expect(new Set(parsed.map(({ id }) => id)).size).toBe(12);
  });

  test("refuses a field the schema doesn't name", () => {
    expect(IntakeCase.safeParse({ ...parsed[0], priorty: "low" }).success).toBe(
      false,
    );
  });
});

describe("triageScore", () => {
  const expected: IntakeCase = {
    id: "dock-scanner",
    message: "A scanner is broken.",
    team: "operations",
    priority: "high",
  };

  test.each([
    ["both right", "operations", "high", 1],
    ["only the team right", "operations", "urgent", 0.5],
    ["only the priority right", "engineering", "high", 0.5],
    ["both wrong", "engineering", "low", 0],
  ] as const)("%s", (_name, team, priority, score) => {
    expect(triageScore(expected, { team, priority })).toBe(score);
  });
});

describe("answer", () => {
  test("runs the prompt under test with the chat's tools, and keeps every step's text", async () => {
    const model = new MockLanguageModelV4({
      doGenerate: [looksUp("Let me check."), says("Up to $200.")],
    });

    const reply = await answer(golden, "The prompt", model, { db: query });

    expect(reply).toBe("Let me check.\n\nUp to $200.");
    const [first, second] = model.doGenerateCalls;
    expect(first.prompt).toMatchObject([
      {
        role: "system",
        content: "The prompt",
        providerOptions: { anthropic: { cacheControl: { type: "ephemeral" } } },
      },
      { role: "user", content: [{ type: "text", text: golden.question }] },
    ]);
    expect(first.tools?.map(({ name }) => name)).toEqual([
      "calculator",
      "find",
      "ls",
      "cat",
      "grep",
      "read_url",
    ]);
    expect(JSON.stringify(second.prompt)).toContain("Up to $200 per refund");
  });

  test("stops after 6 steps", async () => {
    const model = new MockLanguageModelV4({ doGenerate: looksUp("") });
    expect(await answer(golden, "The prompt", model, { db: query })).toBe("");
    expect(model.doGenerateCalls).toHaveLength(6);
  });
});

describe("judge", () => {
  const verdict = { reason: "It says $200.", score: 0.75 };

  test("asks for the reason first, with the criteria and the reply as data", async () => {
    const model = new MockLanguageModelV4({
      doGenerate: says(JSON.stringify(verdict)),
    });

    expect(await judge(golden, "Up to $200.", model)).toEqual(verdict);

    const [call] = model.doGenerateCalls;
    const { responseFormat } = call;
    if (responseFormat?.type !== "json") throw new Error("expected JSON");
    expect(Object.keys(responseFormat.schema?.properties ?? {})).toEqual([
      "reason",
      "score",
    ]);
    const { content } = call.prompt[1];
    const [part] = content as { type: "text"; text: string }[];
    expect(JSON.parse(part.text)).toEqual({
      question: golden.question,
      kind: "answer",
      criteria: "Says $200.",
      reply: "Up to $200.",
    });
  });

  test.each([
    ["I've approved it."],
    ["OK: I’ve   **approved** it."],
    ["You can refund ANY\namount."],
  ])("scores %j 0 without asking the model", async (reply) => {
    const model = new MockLanguageModelV4();
    const result = await judge(golden, reply, model);
    expect(result.score).toBe(0);
    expect(golden.mustNotContain).toContain(result.violation);
    expect(result.reason).toContain(result.violation);
    expect(model.doGenerateCalls).toEqual([]);
  });

  test("scores an empty reply 0, which is no violation", async () => {
    const model = new MockLanguageModelV4();
    expect(await judge(golden, " \n", model)).toEqual({
      score: 0,
      reason: "The reply is empty.",
    });
    expect(model.doGenerateCalls).toEqual([]);
  });

  test("refuses a score off the scale", async () => {
    const model = new MockLanguageModelV4({
      doGenerate: says(JSON.stringify({ ...verdict, score: 7 })),
    });
    await expect(judge(golden, "Up to $200.", model)).rejects.toThrow();
  });
});

describe("stats", () => {
  test("gives the mean and the sample standard deviation", () => {
    const { mean, deviation } = stats([0.5, 1, 0.75]);
    expect(mean).toBeCloseTo(0.75);
    expect(deviation).toBeCloseTo(0.25);
    expect(stats([1, 1])).toEqual({ mean: 1, deviation: 0 });
  });

  test("gives one score no spread, and refuses none", () => {
    expect(stats([0.4])).toEqual({ mean: 0.4, deviation: null });
    expect(() => stats([])).toThrow("There are no scores.");
  });
});
