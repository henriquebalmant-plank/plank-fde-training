import { expect, test } from "vitest";

import { anthropic } from "./providers";

// Calls the real Anthropic API with claude-haiku-5-5: well under $0.01 a run.
test("claude-haiku-5-5 answers a one-word question", async () => {
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) {
    throw new Error(
      "Add ANTHROPIC_API_KEY to .env.local to run pnpm test:live",
    );
  }
  const provider = anthropic({ apiKey });
  let reply = "";
  const usage = await provider.stream(
    {
      model: "claude-haiku-5-5",
      system: "Answer in one word.",
      messages: [
        { role: "user", content: "What color is a clear daytime sky?" },
      ],
      maxTokens: 1024,
    },
    (text) => {
      reply += text;
    },
  );
  expect(reply.toLowerCase()).toContain("blue");
  expect(usage.inputTokens).toBeGreaterThan(0);
  expect(usage.outputTokens).toBeGreaterThan(0);
});
