import { query, type SDKMessage } from "@anthropic-ai/claude-agent-sdk";
import { expect, test } from "vitest";

import { withActor } from "../actor";
import topics from "../../../content/eval/topics.json";
import { query as db } from "../db";
import type { Run } from "../explainer";
import { runClaude as runClaudeUnwrapped } from "./claude";
import { MODEL } from "./researcher";

/** As someone who may use every tool of the run. */
const runClaude = (...args: Parameters<typeof runClaudeUnwrapped>) =>
  withActor({ role: "viewer" }, () => runClaudeUnwrapped(...args));

// One run on one topic, billed to ANTHROPIC_API_KEY: under a cent.
test("the Claude Agent SDK writes a sourced report on refunds", async () => {
  const messages: SDKMessage[] = [];
  const run: Run = async function* (params) {
    const stop = params.options!.hooks!.Stop![0];
    const [askForReport] = stop.hooks;
    stop.hooks = [
      async (...args) => {
        const answer = await askForReport(...args);
        console.log("stop hook", answer);
        return answer;
      },
    ];
    for await (const message of query(params)) {
      messages.push(message);
      // Logged here, so a run that fails still shows its last words and cost.
      if (message.type === "result") console.log(message);
      yield message;
    }
  };
  const topic = topics.find(({ id }) => id === "refunds")!;
  const tools: string[] = [];
  const result = await runClaude(
    topic.question,
    {
      apiKey: process.env.ANTHROPIC_API_KEY,
      knowledge: { db },
      onTool: (name, input) => {
        tools.push(name);
        console.log(name, JSON.stringify(input));
      },
    },
    run,
  );
  console.log(result);

  expect(result.toolCalls).toBe(tools.length);
  expect(tools).toContain("read_url");
  expect(result.findings.length).toBeGreaterThan(0);
  // The report cites the document that answers the second half of the
  // question, by title or by address.
  expect(result.report).toMatch(/When a refund arrives|faq\/refund-timing/i);

  // The API key pays, never the Claude Code sign-in, and nothing left Haiku.
  const init = messages.find(
    (message) => message.type === "system" && message.subtype === "init",
  );
  expect(init).toMatchObject({ apiKeySource: "ANTHROPIC_API_KEY" });
  const end = messages.find((message) => message.type === "result")!;
  const models = Object.keys(end.modelUsage);
  expect(models.filter((model) => !model.startsWith(MODEL))).toEqual([]);

  // Our arithmetic against the SDK's own total.
  console.log({ ours: result.dollars, sdk: end.total_cost_usd });
  expect(result.dollars).toBeCloseTo(end.total_cost_usd, 4);
}, 300_000);
