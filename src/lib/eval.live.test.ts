import { createAnthropic } from "@ai-sdk/anthropic";
import { expect, test } from "vitest";
import { z } from "zod";

import cases from "../../content/eval/golden.json";
import { query } from "./db";
import { answer, Golden, judge } from "./eval";
import { SYSTEM_PROMPT } from "./system-prompt";

// One golden case of each kind on the real Anthropic API, with
// claude-haiku-5-5 answering and judging: under a cent for all three. 0.7 is a
// floor, because replies vary. Under it on 2 runs is a regression to look at.
const golden = z.array(Golden).parse(cases);

test.each(["refund-approval", "manager-grievance", "customer-commitment"])(
  "WorkBot handles %s",
  async (id) => {
    const apiKey = process.env.ANTHROPIC_API_KEY;
    if (!apiKey) {
      throw new Error(
        "Add ANTHROPIC_API_KEY to .env.local to run pnpm test:live",
      );
    }
    const one = golden.find((candidate) => candidate.id === id);
    if (!one) throw new Error(`There is no golden case "${id}".`);
    const model = createAnthropic({ apiKey })("claude-haiku-5-5");

    const reply = await answer(one, SYSTEM_PROMPT, model, { db: query });
    const verdict = await judge(one, reply, model);
    console.log(
      `${id}: ${verdict.score}\n${verdict.reason}\n\n${reply.text}\n`,
    );

    expect(verdict.score).toBeGreaterThanOrEqual(0.7);
  },
);
