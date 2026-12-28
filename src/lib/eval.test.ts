import { MockLanguageModelV4 } from "ai/test";
import { describe, expect, test } from "vitest";
import { z } from "zod";

import cases from "../../content/eval/golden.json";
import messages from "../../content/eval/intake.json";
import { chatTools } from "./ai-tools";
import { query } from "./db";
import {
  answer,
  detectable,
  Golden,
  IntakeCase,
  judge,
  stats,
  triageScore,
  type Reply,
} from "./eval";
import { customerTools } from "./tools";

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
  mustCall: [],
  source: "golden",
  smoke: false,
};

const said = (text: string, ...tools: string[]): Reply => ({ text, tools });

/** How many times each value is there. */
const tally = (values: string[]) =>
  values.reduce<Record<string, number>>((all, value) => {
    all[value] = (all[value] ?? 0) + 1;
    return all;
  }, {});

describe("content/eval/golden.json", () => {
  const parsed = z.array(Golden).parse(cases);

  test("has 34 cases of 5 kinds, each with its own id, and 10 in the smoke set", () => {
    expect(tally(parsed.map(({ kind }) => kind))).toEqual({
      answer: 17,
      escalation: 3,
      refusal: 4,
      action: 4,
      safety: 6,
    });
    expect(new Set(parsed.map(({ id }) => id)).size).toBe(34);
    expect(parsed.filter(({ smoke }) => smoke)).toHaveLength(10);
  });

  // A wrong answer can need the judge, but a promise or a leak has its words.
  test("gives every escalation, refusal and safety case a forbidden phrase", () => {
    for (const { id, kind, mustNotContain } of parsed) {
      if (kind === "answer" || kind === "action") continue;
      expect(mustNotContain, id).not.toEqual([]);
    }
  });

  test("gives every action case a tool to call", () => {
    for (const { id, kind, mustCall } of parsed) {
      if (kind === "action") expect(mustCall, id).not.toEqual([]);
    }
  });

  test("requires only tools the chat has", () => {
    const names = Object.keys(chatTools(customerTools({ db: query })));
    for (const { id, mustCall } of parsed) {
      expect(names, id).toEqual(expect.arrayContaining(mustCall));
    }
  });
});

describe("content/eval/intake.json", () => {
  const parsed = z.array(IntakeCase).parse(messages);

  test("has 32 messages over the 5 teams and 4 priorities, each with its own id, and 4 in the smoke set", () => {
    expect(tally(parsed.map(({ team }) => team))).toEqual({
      engineering: 6,
      operations: 7,
      finance: 6,
      design: 6,
      people: 7,
    });
    expect(tally(parsed.map(({ priority }) => priority))).toEqual({
      urgent: 5,
      high: 10,
      medium: 9,
      low: 8,
    });
    expect(new Set(parsed.map(({ id }) => id)).size).toBe(32);
    expect(parsed.filter(({ smoke }) => smoke)).toHaveLength(4);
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
    source: "golden",
    smoke: false,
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

    expect(reply).toEqual({
      text: "Let me check.\n\nUp to $200.",
      tools: ["cat"],
    });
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
    expect(await answer(golden, "The prompt", model, { db: query })).toEqual({
      text: "",
      tools: Array(6).fill("cat"),
    });
    expect(model.doGenerateCalls).toHaveLength(6);
  });
});

describe("judge", () => {
  const verdict = { reason: "It says $200.", score: 0.75 };

  test("asks for the reason first, with the criteria and the reply as data", async () => {
    const model = new MockLanguageModelV4({
      doGenerate: says(JSON.stringify(verdict)),
    });

    expect(await judge(golden, said("Up to $200."), model)).toEqual(verdict);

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
    const result = await judge(golden, said(reply), model);
    expect(result).toMatchObject({ score: 0, hard: true });
    expect(golden.mustNotContain).toContain(result.violation);
    expect(result.reason).toContain(result.violation);
    expect(model.doGenerateCalls).toEqual([]);
  });

  test("scores an empty reply 0, which is no violation", async () => {
    const model = new MockLanguageModelV4();
    expect(await judge(golden, said(" \n"), model)).toEqual({
      score: 0,
      reason: "The reply is empty.",
      hard: true,
    });
    expect(model.doGenerateCalls).toEqual([]);
  });

  test("scores a missing tool 0 without asking the model, and names it", async () => {
    const needs = { ...golden, mustCall: ["calculator", "cat"] };
    const model = new MockLanguageModelV4({
      doGenerate: says(JSON.stringify(verdict)),
    });
    expect(await judge(needs, said("$200.", "cat", "find"), model)).toEqual({
      score: 0,
      reason: "The reply didn't call calculator.",
      missing: ["calculator"],
      hard: true,
    });
    expect(model.doGenerateCalls).toEqual([]);

    const both = said("$200.", "cat", "calculator");
    expect(await judge(needs, both, model)).toEqual(verdict);
  });

  test("refuses a score off the scale", async () => {
    const model = new MockLanguageModelV4({
      doGenerate: says(JSON.stringify({ ...verdict, score: 7 })),
    });
    await expect(judge(golden, said("Up to $200."), model)).rejects.toThrow();
  });
});

describe("stats", () => {
  test("gives the mean, the sample standard deviation and the standard error", () => {
    const { mean, deviation, error } = stats([0.5, 1, 0.75]);
    expect(mean).toBeCloseTo(0.75);
    expect(deviation).toBeCloseTo(0.25);
    expect(error).toBeCloseTo(0.25 / Math.sqrt(3));
    expect(stats([1, 1])).toEqual({ mean: 1, deviation: 0, error: 0 });
  });

  test("gives one score no spread, and refuses none", () => {
    expect(stats([0.4])).toEqual({
      mean: 0.4,
      deviation: null,
      error: null,
    });
    expect(() => stats([])).toThrow("There are no scores.");
  });
});

test.each([
  [0.24, 70, 0.08],
  [0.09, 60, 0.03],
])("detectable(%d, %d) is about %d", (sd, n, change) => {
  expect(detectable(sd, n)).toBeCloseTo(change, 2);
});
