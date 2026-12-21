import { createAnthropic } from "@ai-sdk/anthropic";
import { expect, test } from "vitest";

import { extractMemories } from "./memory";

// Calls the real Anthropic API once with claude-haiku-5-5: well under $0.01.
test("claude-haiku-5-5 finds facts about the person", async () => {
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) {
    throw new Error(
      "Add ANTHROPIC_API_KEY to .env.local to run pnpm test:live",
    );
  }
  // The person is made up, so the facts can be printed.
  const memories = await extractMemories(
    createAnthropic({ apiKey })("claude-haiku-5-5"),
    {
      user: "I'm on the finance team and I like short answers. Who approves a $300 refund?",
      assistant: "A support lead approves refunds over $200.",
    },
    [],
  );
  console.log(memories);

  expect(memories.length).toBeGreaterThanOrEqual(1);
  expect(memories.length).toBeLessThanOrEqual(3);
  expect(memories.map(({ text }) => text).join(" ")).toMatch(/finance|short/i);
});
