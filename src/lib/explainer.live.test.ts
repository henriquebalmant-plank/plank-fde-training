import { query, type SDKMessage } from "@anthropic-ai/claude-agent-sdk";
import { afterEach, expect, test, vi } from "vitest";

import { query as db } from "./db";
import { explain, type Run } from "./explainer";

const MODEL = "claude-haiku-5-5";

afterEach(() => {
  vi.unstubAllEnvs();
});

// Runs the real pipeline on this machine's Claude Code sign-in, with every
// agent on claude-haiku-5-5. explain() caps a run at $0.50.
test("the agents explain the $200 refund limit to the customer", async () => {
  // vitest.live.config.ts loads the key, and the SDK would use it.
  vi.stubEnv("ANTHROPIC_API_KEY", undefined);

  const messages: SDKMessage[] = [];
  const run: Run = async function* (params) {
    for await (const message of query(params)) {
      messages.push(message);
      yield message;
    }
  };
  const { approved, reply, trace, cost, turns } = await explain(
    "Can support refund my $250 order right away, or does someone need to approve it?",
    {
      trace: ({ ms, agent, action }) => console.log(ms, agent, action),
      text: (text) => console.log(text),
    },
    { db },
    run,
    MODEL,
  );
  console.log({ approved, cost, turns });

  const actions = trace.map(({ action }) => action);
  expect(actions[0]).toBe("asks researcher");
  expect(actions).toContain("asks writer");
  expect(actions.indexOf("asks writer")).toBeLessThan(
    actions.lastIndexOf("asks editor"),
  );
  // The question doesn't name the $200 limit, so it comes from the policy.
  expect(reply).toContain("200");
  expect(reply).toMatch(/approv/i);

  // Only the researcher has tools of its own, and nothing left Haiku.
  const callers = trace.filter(({ action }) => action.startsWith("calls "));
  expect(new Set(callers.map(({ agent }) => agent))).toEqual(
    new Set(["researcher"]),
  );
  const calls = callers.map(({ action }) => action.split(" ")[1]);
  expect(calls[0]).toBe("find");
  expect(calls).toContain("cat");
  const result = messages.find((message) => message.type === "result");
  const models = Object.keys(result?.modelUsage ?? {});
  console.log(models);
  expect(models.length).toBeGreaterThan(0);
  expect(models.filter((model) => !model.startsWith(MODEL))).toEqual([]);
}, 300_000);
