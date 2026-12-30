import { expect, test } from "vitest";

import { withActor } from "../actor";
import topics from "../../../content/eval/topics.json";
import { query as db } from "../db";
import { runOpenAI as runOpenAIUnwrapped } from "./openai";

/** As someone who may use every tool of the run. */
const runOpenAI = (...args: Parameters<typeof runOpenAIUnwrapped>) =>
  withActor({ role: "viewer" }, () => runOpenAIUnwrapped(...args));

// One run on the real Anthropic API with claude-haiku-5-5: under a cent.
test("the OpenAI Agents SDK writes a sourced report on refunds", async () => {
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) {
    throw new Error(
      "Add ANTHROPIC_API_KEY to .env.local to run pnpm test:live",
    );
  }
  const { question } = topics.find(({ id }) => id === "refunds")!;
  const result = await runOpenAI(question, {
    apiKey,
    knowledge: { db },
    onTool: (name, input) => console.log(name, JSON.stringify(input)),
  });
  console.log(result);

  expect(result.findings.length).toBeGreaterThan(0);
  expect(result.report).toMatch(/finance/i);
  // The policy's title, which is how a report cites it.
  expect(result.report).toContain("Refunds");
  expect(result.usage.inputTokens).toBeGreaterThan(0);
  expect(result.dollars).toBeGreaterThan(0);
});
