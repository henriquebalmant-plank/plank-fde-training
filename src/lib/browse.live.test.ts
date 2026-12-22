import { createAnthropic } from "@ai-sdk/anthropic";
import { expect, test } from "vitest";

import { browse, chromeBrowser } from "./browser-agent";

// Drives the Chrome installed on this machine with claude-haiku-5-5: one call
// with a screenshot per step, about a cent at most.
test("claude-haiku-5-5 looks up an invoice in the legacy portal", async () => {
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) {
    throw new Error(
      "Add ANTHROPIC_API_KEY to .env.local to run pnpm test:live",
    );
  }
  const start = new URL("./fixtures/legacy-portal.html", import.meta.url).href;
  const browser = await chromeBrowser(start);
  try {
    const { status, result, steps, usage } = await browse(
      "Find the payment status of invoice INV-4411 and report it word for word.",
      start,
      createAnthropic({ apiKey })("claude-haiku-5-5"),
      browser,
      { on: { step: (step) => console.log(step) } },
    );
    console.log(`${status} after ${steps.length} steps: ${result}`, usage);

    expect(status).toBe("done");
    expect(usage.inputTokens).toBeGreaterThan(0);
    expect(result).toContain("Paid on 2026-09-10 by ACH, reference FS-88213.");
  } finally {
    await browser.close();
  }
});
