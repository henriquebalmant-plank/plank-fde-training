import path from "node:path";
import { expect, test } from "vitest";

import { fsPolicySource } from "./policy-files";
import { anthropic } from "./providers";
import { research } from "./research";

// Runs the whole chain on the real Anthropic API with claude-haiku-5-5 in both
// roles, policies only: a plan, one extraction per policy and the answer,
// well under $0.01 a run.
test("research answers the refund limit and cites the refunds policy", async () => {
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) {
    throw new Error(
      "Add ANTHROPIC_API_KEY to .env.local to run pnpm test:live",
    );
  }
  const spend: string[] = [];
  const answer = await research(
    "How much can a support agent refund without approval?",
    anthropic({ apiKey }),
    {
      step: (message) => console.log(message),
      text: () => {},
      spend: (model) => spend.push(model),
    },
    {
      small: "claude-haiku-5-5",
      large: "claude-haiku-5-5",
      policies: fsPolicySource(path.join(process.cwd(), "content", "policies")),
    },
  );
  console.log(answer);

  expect(spend.length).toBeGreaterThanOrEqual(3);
  expect(new Set(spend)).toEqual(new Set(["claude-haiku-5-5"]));
  expect(answer).toContain("$200");
  // The refunds policy is a numbered source, and the answer cites that number.
  const n = /^\[(\d+)\] Refunds policy: content\/policies\/refunds\.md$/m.exec(
    answer,
  )?.[1];
  expect(n).toBeDefined();
  const body = answer.slice(0, answer.lastIndexOf("\n\nSources:"));
  expect(body).toContain(`[${n}]`);
});
