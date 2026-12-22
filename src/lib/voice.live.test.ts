import { createAnthropic } from "@ai-sdk/anthropic";
import { expect, test } from "vitest";

import { voiceTurn, type VoiceReply } from "./voice";
import type { Turn } from "./voice-model";

// Calls the real Anthropic API two to four times with claude-haiku-5-5: well
// under $0.01. The caller is made up, so the call can be printed.
test("claude-haiku-5-5 files a caller's report of a broken label printer", async () => {
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) {
    throw new Error(
      "Add ANTHROPIC_API_KEY to .env.local to run pnpm test:live",
    );
  }
  const model = createAnthropic({ apiKey })("claude-haiku-5-5");
  // One answer for each question WorkBot may ask, whatever it asks.
  const answers = [
    "Three of us are sharing the printer at station 2, so orders are going out slowly.",
    "We changed the roll and restarted it twice, and it still prints blanks.",
  ];
  const turns: Turn[] = [
    {
      who: "caller",
      text: "Hi, the label printer at packing station 4 stopped working this morning. Every label comes out blank, and several of us can't pack orders.",
    },
  ];

  let reply: VoiceReply;
  for (;;) {
    reply = await voiceTurn(turns, model);
    turns.push({ who: "workbot", text: reply.say });
    const answer = answers.shift();
    if (reply.done || !answer) break;
    turns.push({ who: "caller", text: answer });
  }
  console.log(turns, reply.request);

  expect(reply.done).toBe(true);
  expect(reply.request).toMatchObject({ status: "open", priority: "high" });
  expect(reply.request?.title).toMatch(/printer/i);
});
