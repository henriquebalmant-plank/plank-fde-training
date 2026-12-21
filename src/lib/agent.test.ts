import { MockLanguageModelV4 } from "ai/test";
import { describe, expect, test, vi } from "vitest";
import { z } from "zod";

import { DEFAULT_LIMITS, runAgent, type AgentOptions } from "./agent";
import type { ToolCall } from "./providers";
import { tool } from "./tools";

type Reply = Awaited<ReturnType<MockLanguageModelV4["doGenerate"]>>;
type Content = Reply["content"][number];

const text = (value: string): Content => ({ type: "text", text: value });

/** `input` is an object, or the raw text the model wrote. */
const call = (id: string, toolName: string, input: unknown): Content => ({
  type: "tool-call",
  toolCallId: id,
  toolName,
  input: typeof input === "string" ? input : JSON.stringify(input),
});

function reply(...content: Content[]): Reply {
  const calls = content.some((part) => part.type === "tool-call");
  return {
    content,
    finishReason: { unified: calls ? "tool-calls" : "stop", raw: undefined },
    usage: {
      inputTokens: { total: 10, noCache: 10, cacheRead: 0, cacheWrite: 0 },
      outputTokens: { total: 5, text: 5, reasoning: 0 },
    },
    warnings: [],
  };
}

/** A model that gives these replies in order, and fails if asked for more. */
function scripted(...replies: Reply[]) {
  let n = 0;
  return new MockLanguageModelV4({
    modelId: "claude-haiku-5-5",
    doGenerate: async () => {
      const next = replies[n++];
      if (!next) throw new Error("The script has no more replies");
      return next;
    },
  });
}

const double = tool({
  name: "double",
  description: "Doubles a number, e.g. 21 gives 42.",
  input: z.object({ n: z.number() }),
  async run({ n }) {
    return String(n * 2);
  },
});

const broken = tool({
  name: "broken",
  description: "Always fails.",
  input: z.object({}),
  async run() {
    throw new Error("disk full");
  },
});

const finish = tool({
  name: "finish",
  description: "Ends the task with a report.",
  input: z.object({ report: z.string().min(1) }),
  async run({ report }) {
    return `Report: ${report}`;
  },
});

function run(
  model: MockLanguageModelV4,
  options: Partial<Omit<AgentOptions, "model">> = {},
) {
  return runAgent({
    model,
    system: "Be brief.",
    task: "Double 21.",
    tools: [double, broken],
    done: finish,
    ...options,
  });
}

/** The messages of the nth request, from 0, without the system prompt. */
const sent = (model: MockLanguageModelV4, n: number) =>
  model.doGenerateCalls[n].prompt.filter((m) => m.role !== "system");

/** Every tool result in the nth request. */
const resultsSent = (model: MockLanguageModelV4, n: number) =>
  sent(model, n)
    .filter((m) => m.role === "tool")
    .flatMap((m) => m.content);

describe("runAgent", () => {
  test("hands a tool's result back to the model, then ends on done", async () => {
    const model = scripted(
      reply(text("I'll double it."), call("a", "double", { n: 21 })),
      reply(call("b", "finish", { report: "42" })),
    );
    expect(await run(model)).toEqual({
      stopped: "answered",
      text: "Report: 42",
      steps: 2,
    });

    const [first] = model.doGenerateCalls;
    expect(first.prompt[0]).toMatchObject({
      role: "system",
      content: "Be brief.",
    });
    expect(first.tools?.map((t) => t.name)).toEqual([
      "double",
      "broken",
      "finish",
    ]);
    expect(sent(model, 1)).toMatchObject([
      { role: "user", content: [{ type: "text", text: "Double 21." }] },
      {
        role: "assistant",
        content: [
          { type: "text", text: "I'll double it." },
          { type: "tool-call", toolCallId: "a", toolName: "double" },
        ],
      },
      {
        role: "tool",
        content: [
          {
            type: "tool-result",
            toolCallId: "a",
            toolName: "double",
            output: { type: "text", value: "42" },
          },
        ],
      },
    ]);
  });

  test("reports thoughts, tool calls and spend in order", async () => {
    const events: unknown[] = [];
    const model = scripted(
      reply(text("I'll double it."), call("a", "double", { n: 21 })),
      reply(text("It is 42.")),
    );
    await run(model, {
      on: {
        thought: (value) => events.push(value),
        tool: (made) => events.push(made),
        spend: (id, usage) => events.push([id, usage]),
      },
    });
    const spend = ["claude-haiku-5-5", { inputTokens: 10, outputTokens: 5 }];
    expect(events).toEqual([
      spend,
      "I'll double it.",
      { name: "double", input: { n: 21 }, result: "42", failed: false },
      // The final text is the answer, not a thought.
      spend,
    ]);
  });

  test("a tool that throws reaches the model as an error and the loop goes on", async () => {
    const model = scripted(
      reply(call("a", "broken", {})),
      reply(call("b", "double", { n: 4 })),
      reply(call("c", "finish", { report: "8" })),
    );
    expect(await run(model)).toMatchObject({ stopped: "answered", steps: 3 });
    expect(resultsSent(model, 1)).toMatchObject([
      {
        toolCallId: "a",
        output: { type: "error-text", value: "broken failed: disk full" },
      },
    ]);
    expect(resultsSent(model, 2)).toMatchObject([
      { toolCallId: "a" },
      { toolCallId: "b", output: { type: "text", value: "8" } },
    ]);
  });

  test("an unknown tool and rejected input each get exactly one error result", async () => {
    const calls: ToolCall[] = [];
    const model = scripted(
      reply(
        call("a", "triple", { n: 1 }),
        call("b", "double", { n: "one" }),
        call("c", "double", '{"n": '),
        call("d", "double", { n: 2 }),
      ),
      reply(text("Done.")),
    );
    await run(model, { on: { tool: (made) => calls.push(made) } });

    const results = resultsSent(model, 1);
    expect(results).toMatchObject([
      {
        toolCallId: "a",
        output: {
          type: "error-text",
          value: expect.stringContaining('no tool named "triple"'),
        },
      },
      {
        toolCallId: "b",
        output: {
          type: "error-text",
          value: expect.stringContaining("Invalid input for double"),
        },
      },
      {
        toolCallId: "c",
        output: {
          type: "error-text",
          value: expect.stringContaining("Invalid input for double"),
        },
      },
      { toolCallId: "d", output: { type: "text", value: "4" } },
    ]);
    expect(results).toHaveLength(4);
    expect(calls.map((c) => c.failed)).toEqual([true, true, true, false]);
  });

  test("a failed done call goes back as an error and the loop goes on", async () => {
    const model = scripted(
      reply(call("a", "finish", { report: "" })),
      reply(call("b", "finish", { report: "42" })),
    );
    expect(await run(model)).toEqual({
      stopped: "answered",
      text: "Report: 42",
      steps: 2,
    });
    expect(resultsSent(model, 1)).toMatchObject([
      { toolCallId: "a", output: { type: "error-text" } },
    ]);
  });

  test("runs every call of the step that ends the run, in order", async () => {
    const calls: string[] = [];
    const model = scripted(
      reply(
        call("a", "finish", { report: "42" }),
        call("b", "double", { n: 21 }),
      ),
    );
    const result = await run(model, {
      on: { tool: ({ name }) => calls.push(name) },
    });
    expect(result).toMatchObject({ text: "Report: 42", steps: 1 });
    expect(calls).toEqual(["finish", "double"]);
  });

  test("a text answer ends the run", async () => {
    const model = scripted(reply(text("It is 42.")));
    expect(await run(model)).toEqual({
      stopped: "answered",
      text: "It is 42.",
      steps: 1,
    });
  });

  test("doesn't run the calls of a reply cut off at the output limit", async () => {
    const ran = vi.fn(async () => "ran");
    const model = scripted(
      {
        ...reply(call("a", "finish", { report: "The ans" })),
        finishReason: { unified: "length", raw: undefined },
      },
      reply(text("42")),
    );
    const result = await run(model, { done: { ...finish, run: ran } });
    expect(result).toMatchObject({ text: "42", steps: 2 });
    expect(ran).not.toHaveBeenCalled();
    expect(resultsSent(model, 1)).toMatchObject([
      { toolCallId: "a", output: { type: "error-text" } },
    ]);
  });

  test("stops at the step limit, after running the last step's calls", async () => {
    const calls: ToolCall[] = [];
    const again = reply(call("a", "double", { n: 1 }));
    const model = scripted(again, again, again);
    const result = await run(model, {
      limits: { steps: 2 },
      on: { tool: (made) => calls.push(made) },
    });
    expect(result).toEqual({ stopped: "steps", steps: 2 });
    expect(model.doGenerateCalls).toHaveLength(2);
    expect(calls).toHaveLength(2);
  });

  test("makes 15 model calls by default", async () => {
    const model = scripted(
      ...Array.from({ length: 16 }, (_, i) =>
        reply(call(`call-${i}`, "double", { n: i })),
      ),
    );
    expect(await run(model)).toEqual({ stopped: "steps", steps: 15 });
    expect(DEFAULT_LIMITS).toEqual({ steps: 15, dollars: 0.5, ms: 120_000 });
  });
});
