import { createAnthropic } from "@ai-sdk/anthropic";
import { expect, test } from "vitest";

import { query } from "./db";
import { investigate } from "./investigate";

// Runs the investigation agent on the real Anthropic API with
// claude-haiku-5-5, without the web tools. The limits cap a run near $0.10.
test("the agent reports the $200 refund limit from the refunds policy", async () => {
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) {
    throw new Error(
      "Add ANTHROPIC_API_KEY to .env.local to run pnpm test:live",
    );
  }
  const tools: string[] = [];
  const { report, findings, stopped } = await investigate(
    "Can a support agent approve a $250 refund alone?",
    {
      model: createAnthropic({ apiKey })("claude-haiku-5-5"),
      knowledge: { db: query },
      limits: { steps: 10, dollars: 0.1, ms: 150_000 },
      on: {
        thought: (text) => console.log(text),
        tool: ({ name, input }) => {
          tools.push(name);
          console.log(name, JSON.stringify(input));
        },
      },
    },
  );
  console.log(report, findings);

  expect(stopped).toBe("answered");
  expect(tools[0]).toBe("find");
  expect(tools).toContain("cat");
  expect(findings.length).toBeGreaterThanOrEqual(1);
  expect(
    findings.some(({ source }) => source.startsWith("policies/refunds#")),
  ).toBe(true);
  expect(report).toContain("$200");
});
