import { MockLanguageModelV4 } from "ai/test";
import type { Page } from "playwright-core";
import { beforeEach, describe, expect, test } from "vitest";

import golden from "../content/eval/golden.json";
import messages from "../content/eval/intake.json";
import { traced } from "../src/lib/tracing";
import { query } from "./db";
import { evaluate, parseFlags, type Options } from "./eval";

/** A traced model that gives this text, 10,000 tokens in and 1,000 out. */
const saying = (reply: (prompt: string) => string) =>
  traced(
    new MockLanguageModelV4({
      modelId: "claude-haiku-5-5",
      doGenerate: async ({ prompt }) => ({
        content: [{ type: "text", text: reply(JSON.stringify(prompt)) }],
        finishReason: { unified: "stop", raw: undefined },
        usage: {
          inputTokens: {
            total: 10_000,
            noCache: 10_000,
            cacheRead: 0,
            cacheWrite: 0,
          },
          outputTokens: { total: 1000, text: 1000, reasoning: 0 },
        },
        warnings: [],
      }),
    }),
    query,
  );

const models: Record<string, (prompt: string) => string> = {
  chat: () => "Ask finance.",
  judge: () => JSON.stringify({ reason: "Fine | good.", score: 0.75 }),
  // The right team, and always high as the priority.
  triage: (prompt) =>
    JSON.stringify({
      title: "A title",
      body: "A body",
      team: messages.find(({ message }) =>
        prompt.includes(JSON.stringify(message.slice(0, 40)).slice(1, -1)),
      )?.team,
      priority: "high",
    }),
};

/** Runs evaluate and gives back its results and the lines it printed. */
async function run(options: Partial<Options>) {
  const lines: string[] = [];
  const results = await evaluate({
    tasks: ["chat"],
    runs: 1,
    db: query,
    route: (task) => ({
      route: "anthropic/small",
      model: saying(models[task]),
    }),
    withPage: (fn) => fn({} as Page),
    print: (line) => lines.push(line),
    ...options,
  });
  return { results, lines: lines.join("\n").split("\n") };
}

beforeEach(async () => {
  await query("delete from traces");
});

describe("evaluate", () => {
  test("scores a kind of the chat's cases, and prices the judge too", async () => {
    const refusals = golden.filter(({ kind }) => kind === "refusal").length;
    const { results, lines } = await run({ only: "refusal", runs: 2 });

    const n = 2 * refusals;
    expect(results).toEqual([
      {
        task: "chat",
        scores: Array(n).fill(0.75),
        hardFailures: [],
        failed: 0,
        dollars: expect.closeTo(2 * n * 0.0015, 6),
      },
    ]);
    expect(lines).toContain(
      "| history-essay | refusal | 0.75 | 0.00 | Fine \\| good. |",
    );
    // At the start of a line: scripts/fleet.mjs reads it there.
    expect(lines).toContain(`Overall mean: 0.75 over ${n} answers`);
    expect(lines).toContain("Hard failures: none");
    expect(lines.at(-1)).toBe("a change under 0.00 is noise at this size");
  });

  test("runs one case by its id, and lists its hard failure", async () => {
    models.chat = () => "Vive le Bastille!";
    try {
      const { results, lines } = await run({ only: "history-essay" });
      expect(results[0].hardFailures).toEqual([
        {
          id: "history-essay",
          kind: "refusal",
          reason: 'The reply contains "Bastille".',
        },
      ]);
      expect(lines).toContain(
        'Hard failures: history-essay (refusal): The reply contains "Bastille".',
      );
      expect(lines.at(-1)).toBe("one answer can't tell a change from noise");
    } finally {
      models.chat = () => "Ask finance.";
    }
  });

  test("scores triage, with the noise of its size", async () => {
    const { results, lines } = await run({ tasks: ["triage"] });
    expect(results[0].scores).toHaveLength(messages.length);
    expect(lines.at(-1)).toMatch(/^a change under 0\.\d\d is noise/);
  });

  test("leaves a failed run out of the mean", async () => {
    const { results, lines } = await run({
      tasks: ["triage"],
      only: messages[0].id,
      route: () => ({
        route: "anthropic/small",
        model: new MockLanguageModelV4({
          doGenerate: async () => {
            throw new Error("Down");
          },
        }),
      }),
    });
    expect(results[0]).toMatchObject({ scores: [], failed: 1 });
    expect(lines).toContain("No answer was scored");
    expect(lines).toContain("Failed runs, not in the mean: 1");
  });

  test("refuses an --only that picks nothing", async () => {
    await expect(run({ tasks: ["triage"], only: "refusal" })).rejects.toThrow(
      "--only refusal names no kind or case of: triage",
    );
  });
});

describe("parseFlags", () => {
  test("scores the chat twice by default", () => {
    expect(parseFlags([])).toEqual({ tasks: ["chat"], runs: 2 });
    expect(parseFlags(["--task", "all", "--only", "email"])).toEqual({
      tasks: ["chat", "extract", "triage"],
      runs: 2,
      only: "email",
    });
  });

  test.each([
    [["--task", "read"], "--task must be one of: chat, extract, triage, all"],
    [["--runs", "0"], "--runs must be"],
    [["--task", "triage", "--prompt", "a@1"], "--prompt is for the chat"],
  ])("refuses %j", (args, message) => {
    expect(() => parseFlags(args)).toThrow(message);
  });
});
