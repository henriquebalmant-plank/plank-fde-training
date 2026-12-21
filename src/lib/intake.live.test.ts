import { createAnthropic } from "@ai-sdk/anthropic";
import { expect, test } from "vitest";

import { triage } from "./intake";

// Calls the real Anthropic API once with claude-haiku-5-5: well under $0.01.
test("claude-haiku-5-5 triages an email about a broken label printer", async () => {
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) {
    throw new Error(
      "Add ANTHROPIC_API_KEY to .env.local to run pnpm test:live",
    );
  }
  // The person is made up, so the result can be printed.
  const result = await triage(
    `Hi everyone,

Hope you're all having a good week! The label printer at packing station 4 stopped working this morning. It turns on, but every label comes out blank. We changed the roll and restarted it twice. Three of us are sharing the printer at station 2, so orders are going out slowly.

Could someone take a look today?

Many thanks,
Sam`,
    createAnthropic({ apiKey })("claude-haiku-5-5"),
  );
  console.log(result);

  expect(result.team).toBe("operations");
  expect(["high", "medium"]).toContain(result.priority);
  expect(result.title).toMatch(/printer|label/i);
  expect(result.title.length).toBeLessThan(120);
  expect(result.body).not.toMatch(/hi everyone|many thanks/i);
});
