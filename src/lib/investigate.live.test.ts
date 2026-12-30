import { createAnthropic } from "@ai-sdk/anthropic";
import { expect, test } from "vitest";

import { withActor } from "./actor";
import { query } from "./db";
import { investigate as investigateUnwrapped } from "./investigate";
import { customerSections } from "./knowledge-tools";

/** As someone who may use every tool of the run. */
const investigate = (...args: Parameters<typeof investigateUnwrapped>) =>
  withActor({ role: "agent" }, () => investigateUnwrapped(...args));

// One run on the real Anthropic API, on claude-haiku-5-5. It should cost about
// a cent; the limit stops it before $0.30.
test("the analyst reports from the procurement policy and a public page", async () => {
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) {
    throw new Error(
      "Add ANTHROPIC_API_KEY to .env.local to run pnpm test:live",
    );
  }
  const model = createAnthropic({ apiKey })("claude-haiku-5-5");
  const { report, findings, stopped, total } = await investigate(
    "We want to order from a new supplier, whose site is https://example.com. " +
      "What does that page say the site is for, and who has to check a new supplier before the first order?",
    model,
    {
      knowledge: { db: query, sections: customerSections },
      limits: { dollars: 0.25, ms: 150_000 },
      on: {
        log: ({ at, ...entry }) =>
          console.log(at.toISOString(), JSON.stringify(entry).slice(0, 300)),
      },
    },
  );
  console.log(report, findings, total);

  expect(stopped).toBe("answered");
  expect(report).toContain("policies/procurement#New suppliers");
  expect(report).toContain("https://example.com");
  expect(report).toContain("Finance");
  expect(total).toBeLessThan(0.3);
});
