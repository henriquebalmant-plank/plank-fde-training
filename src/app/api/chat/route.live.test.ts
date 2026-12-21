import { type UIMessageChunk } from "ai";
import { expect, test } from "vitest";

import { POST } from "./route";

// Calls the real Anthropic API with claude-haiku-5-5 (vitest.live.config.ts
// sets CHAT_MODEL): well under $0.01 a run.
test("claude-haiku-5-5 calls the calculator in the stream", async () => {
  if (!process.env.ANTHROPIC_API_KEY) {
    throw new Error(
      "Add ANTHROPIC_API_KEY to .env.local to run pnpm test:live",
    );
  }
  const response = await POST(
    new Request("http://localhost/api/chat", {
      method: "POST",
      body: JSON.stringify({
        id: "live",
        messages: [
          {
            id: "m1",
            role: "user",
            parts: [{ type: "text", text: "What is 1234 * 5678?" }],
          },
        ],
      }),
    }),
  );
  expect(response.status).toBe(200);

  const chunks = (await response.text())
    .split("\n\n")
    .filter((line) => line.startsWith("data: {"))
    .map((line) => JSON.parse(line.slice("data: ".length)) as UIMessageChunk);
  const call = chunks.find((chunk) => chunk.type === "tool-input-available");
  const output = chunks.find((chunk) => chunk.type === "tool-output-available");
  console.log("tool call:", call, "\nresult:", output);

  expect(call).toMatchObject({ toolName: "calculator" });
  expect(output).toMatchObject({ output: "7006652" });
});
