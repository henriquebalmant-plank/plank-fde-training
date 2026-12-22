import { createAnthropic } from "@ai-sdk/anthropic";
import { expect, test } from "vitest";

import { query } from "./db";
import { investigate } from "./investigate";

// Runs the analyst and its knowledge specialist on the real Anthropic API,
// all on claude-haiku-5-5. The limits cap the analyst near $0.10 and each
// specialist call at $0.20; a run costs about a cent.
test("the analyst reports the $200 refund limit from the refunds policy", async () => {
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) {
    throw new Error(
      "Add ANTHROPIC_API_KEY to .env.local to run pnpm test:live",
    );
  }
  const model = createAnthropic({ apiKey })("claude-haiku-5-5");
  const { report, findings, stopped, log, cost, total } = await investigate(
    "Can a support agent approve a $250 refund alone?",
    { analyst: model, specialist: model },
    {
      knowledge: { db: query },
      limits: { steps: 10, dollars: 0.1, ms: 150_000 },
      on: {
        log: ({ at, ...entry }) =>
          console.log(at.toISOString(), JSON.stringify(entry).slice(0, 300)),
      },
    },
  );
  console.log(report, findings, cost, total);

  const calls = log.flatMap((e) =>
    e.kind === "tool" ? [`${e.agent} ${e.name}`] : [],
  );
  expect(stopped).toBe("answered");
  expect(calls[0]).toBe("knowledge find");
  expect(calls).toContain("analyst ask_knowledge_base");
  expect(
    findings.some(({ source }) => source.startsWith("policies/refunds#")),
  ).toBe(true);
  expect(report).toContain("$200");
  expect(report).toContain("policies/refunds#");
});
