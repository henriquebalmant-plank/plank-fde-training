import { expect, test } from "vitest";

import { anthropic, type ToolCall } from "./providers";
import { createTools } from "./tools";

// Calls the real Anthropic API with claude-haiku-5-5: well under $0.01 a run.
function provider() {
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) {
    throw new Error(
      "Add ANTHROPIC_API_KEY to .env.local to run pnpm test:live",
    );
  }
  return anthropic({ apiKey });
}

test("claude-haiku-5-5 answers a one-word question", async () => {
  let reply = "";
  const usage = await provider().stream(
    {
      model: "claude-haiku-5-5",
      system: "Answer in one word.",
      messages: [
        { role: "user", content: "What color is a clear daytime sky?" },
      ],
      maxTokens: 1024,
    },
    {
      text: (text) => {
        reply += text;
      },
    },
  );
  expect(reply.toLowerCase()).toContain("blue");
  expect(usage.inputTokens).toBeGreaterThan(0);
  expect(usage.outputTokens).toBeGreaterThan(0);
});

test("claude-haiku-5-5 multiplies through the calculator", async () => {
  // save_note's query is never called here: the model only needs the calculator.
  const tools = createTools({
    query: async () => {
      throw new Error("No database in this test");
    },
  }).filter((t) => t.name === "calculator");
  expect(tools).toHaveLength(1);

  let reply = "";
  const calls: ToolCall[] = [];
  await provider().stream(
    {
      model: "claude-haiku-5-5",
      system: "Use the tools you have.",
      messages: [{ role: "user", content: "What is 1234 * 5678?" }],
      maxTokens: 1024,
      tools,
    },
    {
      text: (text) => {
        reply += text;
      },
      tool: (call) => {
        calls.push(call);
        console.log(
          `${call.name}(${JSON.stringify(call.input)}) -> ${call.result}`,
        );
      },
    },
  );
  console.log(reply);
  expect(calls).toContainEqual(
    expect.objectContaining({ name: "calculator", failed: false }),
  );
  // The model may write 7,006,652.
  expect(reply.replace(/[,\s]/g, "")).toContain("7006652");
});
