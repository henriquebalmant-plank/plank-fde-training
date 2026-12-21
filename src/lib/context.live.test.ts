import { createAnthropic } from "@ai-sdk/anthropic";
import type { UIMessage } from "ai";
import { expect, test } from "vitest";

import { summarize } from "./context";

// One call to the real Anthropic API with claude-haiku-5-5: well under $0.01.
test("claude-haiku-5-5 summarizes 3 messages in under 150 words", async () => {
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) {
    throw new Error(
      "Add ANTHROPIC_API_KEY to .env.local to run pnpm test:live",
    );
  }
  const messages: UIMessage[] = [
    {
      id: "1",
      role: "user",
      parts: [
        {
          type: "text",
          text: "I'm planning the Lisbon offsite for 14 people in March. The budget is $9,000. What does the venue charge?",
        },
      ],
    },
    {
      id: "2",
      role: "assistant",
      parts: [
        {
          type: "tool-read_url",
          toolCallId: "call-1",
          state: "output-available",
          input: { url: "https://example.com/venue" },
          output: "Casa do Rio. Day rate: $450 per day, up to 20 people.",
        },
        {
          type: "text",
          text: "Casa do Rio charges $450 per day for up to 20 people, so 14 fit.",
        },
      ],
    },
    {
      id: "3",
      role: "user",
      parts: [
        {
          type: "text",
          text: "Good, let's take it for 3 days. I still need to pick a caterer.",
        },
      ],
    },
  ];
  const summary = await summarize(
    createAnthropic({ apiKey })("claude-haiku-5-5"),
    messages,
  );
  console.log(summary);

  expect(summary.split(/\s+/).length).toBeLessThan(150);
  expect(summary).toContain("Lisbon");
  expect(summary).toMatch(/9,?000/);
  expect(summary).toMatch(/cater/i);
});
