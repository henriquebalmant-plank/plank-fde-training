import { MockLanguageModelV4 } from "ai/test";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { z } from "zod";

import { DEFAULT_LIMITS, runAgent, type AgentOptions } from "./agent";
import { costOf, type ToolCall } from "./providers";
import { tool } from "./tool";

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

/** What one reply costs: 10 x $0.10 + 5 x $0.50 per million tokens. */
const REPLY = 0.0000035;
/** The dollars of a run of n replies. */
const dollars = (n: number) => expect.closeTo(n * REPLY, 10) as number;

const double = tool({
  name: "double",
  access: "public",
  description: "Doubles a number, e.g. 21 gives 42.",
  input: z.object({ n: z.number() }),
  async run({ n }) {
    return String(n * 2);
  },
});

const broken = tool({
  name: "broken",
  access: "public",
  description: "Always fails.",
  input: z.object({}),
  async run() {
    throw new Error("disk full");
  },
});

const finish = tool({
  name: "finish",
  access: "public",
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
      dollars: dollars(2),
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
    expect(await run(model)).toMatchObject({
      stopped: "answered",
      steps: 3,
      dollars: dollars(3),
    });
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
      dollars: dollars(2),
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
      dollars: dollars(1),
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
    expect(result).toEqual({ stopped: "steps", steps: 2, dollars: dollars(2) });
    expect(model.doGenerateCalls).toHaveLength(2);
    expect(calls).toHaveLength(2);
  });

  test("makes 15 model calls by default", async () => {
    const model = scripted(
      ...Array.from({ length: 16 }, (_, i) =>
        reply(call(`call-${i}`, "double", { n: i })),
      ),
    );
    expect(await run(model)).toEqual({
      stopped: "steps",
      steps: 15,
      dollars: dollars(15),
    });
    expect(DEFAULT_LIMITS).toEqual({ steps: 15, dollars: 0.5, ms: 120_000 });
  });
});

describe("the dollar limit", () => {
  const again = reply(call("a", "double", { n: 1 }));

  test("ends the run before the next call once it is reached", async () => {
    const calls: ToolCall[] = [];
    const model = scripted(again, again, again);
    const result = await run(model, {
      limits: { dollars: 0.000005 },
      on: { tool: (made) => calls.push(made) },
    });
    expect(result).toEqual({
      stopped: "dollars",
      steps: 2,
      dollars: dollars(2),
    });
    expect(model.doGenerateCalls).toHaveLength(2);
    expect(calls).toHaveLength(2);
  });

  test("keeps an answer given by the call that goes over it", async () => {
    const model = scripted(reply(call("a", "finish", { report: "42" })));
    expect(await run(model, { limits: { dollars: 0.000001 } })).toEqual({
      stopped: "answered",
      text: "Report: 42",
      steps: 1,
      dollars: dollars(1),
    });
  });

  test("prices each call by the model that answered it", async () => {
    // As a chain does after a fallback: Haiku's id, and Sonnet's reply.
    const model = scripted({
      ...reply(text("42")),
      response: { modelId: "claude-sonnet-5-5-20260901" },
    });
    const spend = vi.fn();
    const usage = { inputTokens: 10, outputTokens: 5 };
    expect(await run(model, { on: { spend } })).toMatchObject({
      dollars: costOf("claude-sonnet-5-5", usage),
    });
    expect(spend.mock.calls).toEqual([["claude-sonnet-5-5", usage]]);
  });

  test("refuses a model without a listed price before the first call", async () => {
    const model = new MockLanguageModelV4({
      modelId: "claude-unknown",
      doGenerate: reply(text("Hi")),
    });
    await expect(run(model)).rejects.toThrow(
      "No price is listed for claude-unknown",
    );
    expect(model.doGenerateCalls).toHaveLength(0);
  });
});

describe("the time limit", () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  /** Runs with a 1-second limit and moves the clock well past it. */
  async function runOut(
    model: MockLanguageModelV4,
    options: Parameters<typeof run>[1] = {},
  ) {
    const running = run(model, { limits: { ms: 1000 }, ...options });
    await vi.advanceTimersByTimeAsync(10_000);
    return running;
  }

  /** Works for 5 seconds, then fails: too late for anyone to catch it. */
  const slow = tool({
    name: "slow",
    access: "public",
    description: "Takes 5 seconds, then fails.",
    input: z.object({}),
    async run() {
      await new Promise((resolve) => setTimeout(resolve, 5000));
      throw new Error("too late");
    },
  });

  test("aborts a slow model call and keeps the steps before it", async () => {
    const calls: ToolCall[] = [];
    let n = 0;
    const model = new MockLanguageModelV4({
      modelId: "claude-haiku-5-5",
      doGenerate: async ({ abortSignal }) => {
        if (n++ === 0) return reply(call("a", "double", { n: 21 }));
        // Like fetch: pending until it is aborted, then it rejects.
        return new Promise((_, reject) => {
          abortSignal?.addEventListener("abort", () =>
            reject(abortSignal.reason),
          );
        });
      },
    });
    expect(
      await runOut(model, { on: { tool: (made) => calls.push(made) } }),
    ).toEqual({ stopped: "time", steps: 2, dollars: dollars(1) });
    expect(model.doGenerateCalls[1].abortSignal?.aborted).toBe(true);
    expect(calls).toMatchObject([{ name: "double", result: "42" }]);
  });

  test("stops waiting for a slow tool and runs nothing after it", async () => {
    const calls: string[] = [];
    const model = scripted(
      reply(
        call("a", "double", { n: 1 }),
        call("b", "slow", {}),
        call("c", "double", { n: 2 }),
      ),
    );
    const result = await runOut(model, {
      tools: [double, slow],
      on: { tool: ({ name }) => calls.push(name) },
    });
    expect(result).toEqual({ stopped: "time", steps: 1, dollars: dollars(1) });
    expect(calls).toEqual(["double"]);
  });

  test("keeps an answer given before a slow tool ran out the time", async () => {
    const model = scripted(
      reply(call("a", "finish", { report: "42" }), call("b", "slow", {})),
    );
    expect(await runOut(model, { tools: [slow] })).toEqual({
      stopped: "answered",
      text: "Report: 42",
      steps: 1,
      dollars: dollars(1),
    });
  });

  test("makes no model call once the time is up", async () => {
    const model = scripted(reply(text("Hi")));
    expect(await run(model, { limits: { ms: 0 } })).toEqual({
      stopped: "time",
      steps: 0,
      dollars: dollars(0),
    });
    expect(model.doGenerateCalls).toHaveLength(0);
  });

  test("still throws a model error, and leaves no timer behind", async () => {
    const model = new MockLanguageModelV4({
      modelId: "claude-haiku-5-5",
      doGenerate: async () => {
        throw new Error("bad request");
      },
    });
    await expect(run(model)).rejects.toThrow("bad request");
    expect(vi.getTimerCount()).toBe(0);
  });
});
