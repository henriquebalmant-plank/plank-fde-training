import { MockLanguageModelV4 } from "ai/test";
import { expect, test } from "vitest";

import { query } from "./db";
import { topFive } from "./top-five";

function answering(text: string) {
  return new MockLanguageModelV4({
    doGenerate: async () => ({
      content: [{ type: "text", text }],
      finishReason: { unified: "stop", raw: undefined },
      usage: {
        inputTokens: { total: 10, noCache: 10, cacheRead: 0, cacheWrite: 0 },
        outputTokens: { total: 5, text: 5, reasoning: 0 },
      },
      warnings: [],
    }),
  });
}

test("answers from the 5 best sections in one call", async () => {
  const model = answering(" Up to $200. ");

  const result = await topFive("Who approves a $250 refund?", {
    model,
    knowledge: { db: query },
  });

  expect(result.answer).toBe("Up to $200.");
  expect(result.usage).toEqual({ inputTokens: 10, outputTokens: 5 });
  expect(result.sections).toHaveLength(5);
  expect(model.doGenerateCalls).toHaveLength(1);
  const prompt = JSON.stringify(model.doGenerateCalls[0].prompt);
  for (const section of result.sections) expect(prompt).toContain(section);
  expect(prompt).toContain("Question: Who approves a $250 refund?");
});

test("still asks when no section matches", async () => {
  const model = answering("I could not find it.");

  const result = await topFive("zzzz", { model, knowledge: { db: query } });

  expect(result.sections).toEqual([]);
  expect(JSON.stringify(model.doGenerateCalls[0].prompt)).toContain(
    "No section matches.",
  );
});
