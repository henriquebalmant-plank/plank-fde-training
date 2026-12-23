// For tests that check who a model call is recorded for.
import { generateText } from "ai";
import { MockLanguageModelV4 } from "ai/test";

import { query } from "../db";
import { traced } from "../tracing";

/** One traced call, for a mock that stands in for code that calls a model. */
export async function modelCall(): Promise<void> {
  const model = new MockLanguageModelV4({
    doGenerate: {
      content: [{ type: "text", text: "ok" }],
      finishReason: { unified: "stop", raw: undefined },
      usage: {
        inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 },
        outputTokens: { total: 1, text: 1, reasoning: 0 },
      },
      warnings: [],
    },
  });
  await generateText({ model: traced(model, query), prompt: "Hi" });
}

/** Who and what each call since the last time was recorded for, in order. */
export async function takeTraces() {
  const rows = await query<{
    id: string;
    tenant: string;
    name: string;
    prompt: string | null;
  }>("delete from traces returning id::text as id, tenant, name, prompt");
  return rows
    .sort((a, b) => Number(a.id) - Number(b.id))
    .map(({ tenant, name, prompt }) => ({ tenant, name, prompt }));
}
