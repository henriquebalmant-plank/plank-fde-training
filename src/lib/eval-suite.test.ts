import { NoObjectGeneratedError } from "ai";
import { MockLanguageModelV4 } from "ai/test";
import type { Page } from "playwright-core";
import { describe, expect, test, vi } from "vitest";

import messages from "../../content/eval/intake.json";
import { settingsWith } from "./customer";
import { query } from "./db";
import type { DocumentResult, Expected } from "./eval-documents";
import {
  chatSuite,
  documentVerdict,
  extractSuite,
  firstRoute,
  triageSuite,
} from "./eval-suite";

type Generated = Awaited<ReturnType<MockLanguageModelV4["doGenerate"]>>;

const says = (text: string): Generated => ({
  content: [{ type: "text", text }],
  finishReason: { unified: "stop", raw: undefined },
  usage: {
    inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 },
    outputTokens: { total: 1, text: 1, reasoning: 0 },
  },
  warnings: [],
});

/** A model that gives these texts, one per call. */
const saying = (...texts: string[]) =>
  new MockLanguageModelV4({ doGenerate: texts.map(says) });

test("chatSuite answers with the prompt and has the judge score the reply", async () => {
  const model = saying("Ask a support lead.");
  const judge = saying(JSON.stringify({ reason: "Fine.", score: 0.75 }));
  const cases = await chatSuite({ model, judge, prompt: "Be kind", db: query });

  const one = cases.find(({ id }) => id === "refund-approval");
  expect(one).toMatchObject({ kind: "answer", smoke: expect.any(Boolean) });
  expect(await one?.run()).toEqual({ score: 0.75, reason: "Fine." });
  expect(model.doGenerateCalls[0].prompt[0].content).toBe("Be kind");
  expect(JSON.stringify(judge.doGenerateCalls[0].prompt)).toContain(
    "Ask a support lead.",
  );
});

test("triageSuite scores the team and the priority, and says what is wrong", async () => {
  const [{ id, team, priority }] = messages;
  const request = { title: "A title", body: "A body", team };
  const [one] = await triageSuite({
    model: saying(
      JSON.stringify({ ...request, priority }),
      JSON.stringify({ ...request, priority: "low" }),
    ),
  });

  expect(one).toMatchObject({ id, kind: team });
  expect(await one.run()).toEqual({
    score: 1,
    reason: "The team and the priority are right.",
  });
  expect(await one.run()).toEqual({
    score: 0.5,
    reason: `priority: expected ${priority}, got low`,
  });
});

describe("extractSuite", () => {
  /** Text documents never touch the page, so it only opens and closes. */
  function fakePage() {
    const close = vi.fn(async () => {});
    const page = {
      context: () => ({ newPage: async () => ({ close }) }),
    } as unknown as Page;
    return { page, close };
  }

  test("names a case by its file, and scores a wrong kind as a hard failure", async () => {
    const { page, close } = fakePage();
    const email = {
      from: null,
      to: null,
      subject: null,
      intent: "complaint",
      urgency: "high",
      actions: [],
    };
    const model = saying(
      ...[{ type: "letter" }, email].map((data) =>
        JSON.stringify({ data, confidence: [] }),
      ),
    );
    const cases = await extractSuite({ model, page });
    const one = cases.find(({ id }) => id === "email-1.txt");

    expect(one?.kind).toBe("email");
    expect(await one?.run()).toMatchObject({
      score: 0,
      reason: expect.stringContaining("kind: expected email"),
      hard: true,
    });
    expect(close).toHaveBeenCalledOnce();
  });

  test("throws an outage, and still closes its page", async () => {
    const { page, close } = fakePage();
    const model = new MockLanguageModelV4({
      doGenerate: async () => {
        throw new Error("Down");
      },
    });
    const cases = await extractSuite({ model, page });
    const one = cases.find(({ id }) => id === "email-1.txt");
    await expect(one?.run()).rejects.toThrow("Down");
    expect(close).toHaveBeenCalledOnce();
  });

  test("scores a reply that never fits the schema as a hard failure", async () => {
    const { page } = fakePage();
    const model = new MockLanguageModelV4({ doGenerate: says("not JSON") });
    const cases = await extractSuite({ model, page });
    const one = cases.find(({ id }) => id === "email-1.txt");
    expect(await one?.run()).toMatchObject({
      score: 0,
      reason: expect.stringContaining("doesn't fit its schema"),
      hard: true,
    });
    expect(model.doGenerateCalls).toHaveLength(3);
  });
});

describe("documentVerdict", () => {
  const expected: Expected = {
    kind: "email",
    fields: { from: "Ana", to: "Ben" },
    source: "golden",
    smoke: false,
  };
  const result: DocumentResult = {
    kind: "email",
    right: 2,
    fields: 2,
    attempts: 1,
    misses: [],
  };

  test("a wrong field only costs its share", () => {
    expect(documentVerdict(expected, result)).toEqual({
      score: 1,
      reason: "Every field is right.",
    });
    const misses = ['to: expected "Ben", got null'];
    expect(documentVerdict(expected, { ...result, right: 1, misses })).toEqual({
      score: 0.5,
      reason: misses[0],
    });
  });

  test("only a misfit is a score; any other error is thrown", () => {
    const misfit = new NoObjectGeneratedError({
      message: "No object",
      response: { id: "1", timestamp: new Date(), modelId: "m" },
      usage: {} as never,
      finishReason: "stop",
    });
    const failed = (error: unknown) => ({
      ...result,
      attempts: null,
      failure: { error },
    });
    expect(documentVerdict(expected, failed(misfit)).hard).toBe(true);
    const down = new Error("Down");
    expect(() => documentVerdict(expected, failed(down))).toThrow(down);
  });
});

describe("firstRoute", () => {
  test("is the task's first route, or its override", () => {
    const keys = { anthropic: "key" };
    expect(
      firstRoute("chat", { keys, routes: settingsWith().routes }).route,
    ).toBe("anthropic/small");
    const large = firstRoute("chat", {
      keys,
      routes: settingsWith({ chat: "anthropic/large" }).routes,
    });
    expect(large.route).toBe("anthropic/large");
    expect(large.model.modelId).toBe("claude-sonnet-5-5");
  });

  test("names the missing key", () => {
    expect(() =>
      firstRoute("chat", { keys: {}, routes: settingsWith().routes }),
    ).toThrow("Add ANTHROPIC_API_KEY to .env.local.");
  });
});
