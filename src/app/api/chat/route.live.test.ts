import { type UIMessageChunk } from "ai";
import { beforeEach, expect, test, vi } from "vitest";

import { listMemories } from "@/lib/memory";

import { POST } from "./route";

const VISITOR = "0b6c2f4e-5d1a-4c8e-9f3b-7a2d6e1c4b58";

// Next.js provides these two; here the cookie is always set, and what after()
// was given runs when the test says so.
const { tasks } = vi.hoisted(() => ({ tasks: [] as (() => Promise<void>)[] }));
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: () => ({ value: VISITOR }) }),
}));
vi.mock("next/server", () => ({
  after: (task: () => Promise<void>) => tasks.push(task),
}));

beforeEach(() => {
  tasks.length = 0;
});

/** Sends one question in a new conversation and returns the reply's chunks. */
async function ask(text: string): Promise<UIMessageChunk[]> {
  const response = await POST(
    new Request("http://localhost/api/chat", {
      method: "POST",
      body: JSON.stringify({
        id: "live",
        messages: [{ id: "m1", role: "user", parts: [{ type: "text", text }] }],
      }),
    }),
  );
  expect(response.status).toBe(200);
  return (await response.text())
    .split("\n\n")
    .filter((line) => line.startsWith("data: {"))
    .map((line) => JSON.parse(line.slice("data: ".length)) as UIMessageChunk);
}

// Calls the real Anthropic API with claude-haiku-5-5 (vitest.live.config.ts
// sets CHAT_MODEL): well under $0.01 a run.
test("claude-haiku-5-5 calls the calculator in the stream", async () => {
  if (!process.env.ANTHROPIC_API_KEY) {
    throw new Error(
      "Add ANTHROPIC_API_KEY to .env.local to run pnpm test:live",
    );
  }
  const chunks = await ask("What is 1234 * 5678?");
  const call = chunks.find((chunk) => chunk.type === "tool-input-available");
  const output = chunks.find((chunk) => chunk.type === "tool-output-available");
  console.log("tool call:", call, "\nresult:", output);

  expect(call).toMatchObject({ toolName: "calculator" });
  expect(output).toMatchObject({ output: "7006652" });
});

// Two replies and one extraction on claude-haiku-5-5: well under $0.01 a run.
test("a fact from one conversation shapes the next", async () => {
  await ask("I'm on the finance team, and I want one-sentence answers.");
  for (const task of tasks.splice(0)) await task();
  // The person is made up, so the facts can be printed.
  const memories = await listMemories(VISITOR);
  console.log(memories.map(({ kind, text }) => `${kind}: ${text}`));
  expect(memories.length).toBeGreaterThanOrEqual(1);

  const chunks = await ask("Which team am I on?");
  const answer = chunks
    .flatMap((chunk) => (chunk.type === "text-delta" ? [chunk.delta] : []))
    .join("");
  console.log(answer);
  expect(answer).toMatch(/finance/i);
});
