import {
  APICallError,
  generateText,
  isStepCount,
  simulateReadableStream,
  streamText,
  tool,
} from "ai";
import { MockLanguageModelV4 } from "ai/test";
import { beforeEach, describe, expect, test, vi } from "vitest";
import { z } from "zod";

import { query } from "./db";
import { chain, SimulatedOutage } from "./fallback";
import { costOf } from "./providers";
import {
  errorLabel,
  failovers,
  recordTrace,
  spend,
  traced,
  traceSummary,
  withTrace,
  type Trace,
} from "./tracing";

type StreamResult = Awaited<ReturnType<MockLanguageModelV4["doStream"]>>;
type Part = StreamResult["stream"] extends ReadableStream<infer P> ? P : never;

const MODEL = "claude-haiku-5-5";
const SECRET = "the customer's card number";

const usage = {
  inputTokens: { total: 3000, noCache: 1000, cacheRead: 1500, cacheWrite: 500 },
  outputTokens: { total: 200, text: 200, reasoning: 0 },
};
const dollars = costOf(MODEL, {
  inputTokens: 3000,
  outputTokens: 200,
  cachedTokens: 1500,
  cacheWriteTokens: 500,
});

const finish = (unified: "stop" | "tool-calls" | "interrupted"): Part => ({
  type: "finish",
  finishReason: { unified, raw: undefined },
  usage,
});
const text: Part[] = [
  { type: "text-start", id: "t" },
  { type: "text-delta", id: "t", delta: "Hello" },
  { type: "text-end", id: "t" },
];

function answering(modelId = MODEL) {
  return new MockLanguageModelV4({
    modelId,
    doGenerate: async () => ({
      content: [{ type: "text", text: "Hello" }],
      finishReason: { unified: "stop", raw: undefined },
      usage,
      warnings: [],
    }),
  });
}

/** A model whose nth call streams the nth list of parts. */
function streaming(...replies: Part[][]) {
  let call = 0;
  return new MockLanguageModelV4({
    modelId: MODEL,
    doStream: async () => ({
      stream: simulateReadableStream({ chunks: replies[call++] }),
    }),
  });
}

function overloaded() {
  return new APICallError({
    message: SECRET,
    url: "http://localhost",
    requestBodyValues: {},
    statusCode: 529,
    isRetryable: false,
  });
}

const rows = () =>
  query(
    `select tenant, name, prompt, model, input, output, cached, dollars, ms, ok,
       error
     from traces order by id`,
  );

const chat = { tenant: "ana", name: "chat", prompt: "workbot/system@2" };

/** The row of a good call in the chat context. */
const good = {
  ...chat,
  model: MODEL,
  input: 3000,
  output: 200,
  cached: 1500,
  dollars: expect.closeTo(dollars, 12),
  ms: expect.any(Number),
  ok: true,
  error: null,
};

beforeEach(async () => {
  await query("delete from traces");
});

describe("traced", () => {
  test("records a call with its tenant, tokens and dollars", async () => {
    const model = traced(answering(), query);
    const reply = await withTrace(chat, () =>
      generateText({ model, prompt: "Hi" }),
    );

    expect(reply.text).toBe("Hello");
    expect(await rows()).toEqual([good]);
  });

  test("records a stream once it ends", async () => {
    const model = traced(streaming([...text, finish("stop")]), query);
    const reply = withTrace(chat, () => streamText({ model, prompt: "Hi" }));

    expect(await reply.text).toBe("Hello");
    expect(await rows()).toEqual([good]);
  });

  test("records every step of a streamed reply that is read later", async () => {
    const call = (id: string): Part[] => [
      { type: "tool-call", toolCallId: id, toolName: "look", input: "{}" },
      finish("tool-calls"),
    ];
    const reply = withTrace(chat, () =>
      streamText({
        model: traced(
          streaming(call("a"), call("b"), [...text, finish("stop")]),
          query,
        ),
        prompt: "Hi",
        tools: {
          look: tool({ inputSchema: z.object({}), execute: async () => "ok" }),
        },
        stopWhen: isStepCount(5),
      }),
    );

    // Outside withTrace: the reader has no context of its own.
    expect(await reply.text).toBe("Hello");
    expect(await rows()).toEqual([good, good, good]);
  });

  test("a call that finds no context uses the one the model was made in", async () => {
    const model = withTrace(chat, () => traced(answering(), query));
    await generateText({ model, prompt: "Hi" });
    await withTrace({ tenant: "ben", name: "memory" }, () =>
      generateText({ model, prompt: "Hi" }),
    );

    expect(await rows()).toMatchObject([
      { tenant: "ana", name: "chat" },
      { tenant: "ben", name: "memory", prompt: null },
    ]);
  });

  test("a call with no context at all is recorded as unknown", async () => {
    await generateText({ model: traced(answering(), query), prompt: "Hi" });
    expect(await rows()).toMatchObject([
      { tenant: "unknown", name: "unknown", prompt: null },
    ]);
  });

  test("a model without a price costs 0", async () => {
    const model = traced(answering("claude-unknown"), query);
    await generateText({ model, prompt: "Hi" });
    expect(await rows()).toMatchObject([
      { model: "claude-unknown", input: 3000, dollars: 0 },
    ]);
  });

  test("a failed call is recorded without its message, and still throws", async () => {
    const model = traced(
      new MockLanguageModelV4({
        modelId: MODEL,
        doGenerate: async () => {
          throw overloaded();
        },
      }),
      query,
    );
    await expect(
      withTrace(chat, () => generateText({ model, prompt: "Hi" })),
    ).rejects.toThrow(SECRET);

    const recorded = await rows();
    expect(recorded).toEqual([
      {
        ...good,
        input: 0,
        output: 0,
        cached: 0,
        dollars: 0,
        ok: false,
        error: "AI_APICallError 529",
      },
    ]);
    expect(JSON.stringify(recorded)).not.toContain(SECRET);
  });

  test("a stream that can't start is recorded", async () => {
    const model = traced(
      new MockLanguageModelV4({
        modelId: MODEL,
        doStream: async () => {
          throw overloaded();
        },
      }),
      query,
    );
    const onError = vi.fn();
    await withTrace(chat, () =>
      streamText({ model, prompt: "Hi", onError }),
    ).consumeStream();

    expect(onError).toHaveBeenCalled();
    expect(await rows()).toMatchObject([
      { ...chat, ok: false, error: "AI_APICallError 529" },
    ]);
  });

  test.each<[string, Part[], string]>([
    [
      "has an error part",
      [{ type: "error", error: overloaded() }, finish("stop")],
      "AI_APICallError 529",
    ],
    ["is interrupted", [finish("interrupted")], "interrupted"],
  ])("a stream that %s is recorded as failed", async (_how, end, error) => {
    const model = traced(streaming([...text, ...end]), query);
    await withTrace(chat, () =>
      streamText({ model, prompt: "Hi", onError: () => {} }),
    ).consumeStream();

    const recorded = await rows();
    expect(recorded).toEqual([{ ...good, ok: false, error }]);
    expect(JSON.stringify(recorded)).not.toContain(SECRET);
  });

  test("a stream that breaks is recorded, and its reader sees the error", async () => {
    const model = traced(
      new MockLanguageModelV4({
        modelId: MODEL,
        doStream: async () => ({
          stream: new ReadableStream<Part>({
            pull(controller) {
              controller.error(overloaded());
            },
          }),
        }),
      }),
      query,
    );
    const { stream } = await withTrace(chat, () => open(model));

    await expect(stream.getReader().read()).rejects.toThrow(SECRET);
    expect(await rows()).toMatchObject([
      { ...chat, ok: false, error: "AI_APICallError 529" },
    ]);
  });

  test("a stream its reader cancels is recorded once, not as a failure", async () => {
    const cancelled = vi.fn();
    const model = traced(
      new MockLanguageModelV4({
        modelId: MODEL,
        doStream: async () => ({
          stream: new ReadableStream<Part>({
            start: (controller) => controller.enqueue(text[0]),
            cancel: cancelled,
          }),
        }),
      }),
      query,
    );
    const { stream } = await withTrace(chat, () => open(model));
    const reader = stream.getReader();
    await reader.read();
    const waiting = reader.read();
    await reader.cancel("enough");
    await waiting;

    expect(cancelled).toHaveBeenCalledWith("enough");
    expect(await rows()).toMatchObject([{ ...chat, ok: true, error: null }]);
  });

  test.each([
    ["the caller stops", new DOMException("Stop", "AbortError"), true, null],
    [
      "runs out of time",
      new DOMException("Late", "TimeoutError"),
      false,
      "TimeoutError",
    ],
  ])("a call that %s", async (_how, reason, ok, error) => {
    const controller = new AbortController();
    const model = traced(
      new MockLanguageModelV4({
        modelId: MODEL,
        doGenerate: async () => {
          controller.abort(reason);
          throw reason;
        },
      }),
      query,
    );
    await expect(
      generateText({
        model,
        prompt: "Hi",
        abortSignal: controller.signal,
        maxRetries: 0,
      }),
    ).rejects.toThrow();
    expect(await rows()).toMatchObject([{ ok, error }]);
  });

  test("a failing database doesn't break the call", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const db = async () => {
      throw new Error("no database");
    };
    const { text: reply } = await generateText({
      model: traced(answering(), db),
      prompt: "Hi",
    });
    const streamed = streamText({
      model: traced(streaming([...text, finish("stop")]), db),
      prompt: "Hi",
    });

    expect(reply).toBe("Hello");
    expect(await streamed.text).toBe("Hello");
    expect(log).toHaveBeenCalledTimes(2);
    log.mockRestore();
  });
});

/** Starts a stream as the AI SDK does, without reading it. */
function open(model: ReturnType<typeof traced>) {
  if (model.specificationVersion !== "v4") throw new Error("Not a v4 model");
  return model.doStream({
    prompt: [{ role: "user", content: [{ type: "text", text: "Hi" }] }],
  });
}

test("withTrace merges over the outer context, and undefined clears a field", async () => {
  const model = traced(answering(), query);
  const call = () => generateText({ model, prompt: "Hi" });
  await withTrace(chat, async () => {
    await withTrace({ name: "memory", prompt: undefined }, call);
    await call();
  });
  expect(await rows()).toMatchObject([
    { tenant: "ana", name: "memory", prompt: null },
    chat,
  ]);
});

describe("failovers", () => {
  const SONNET = "claude-sonnet-5-5";
  const busy = new APICallError({
    message: SECRET,
    url: "http://localhost",
    requestBodyValues: {},
    statusCode: 529,
    isRetryable: true,
  });
  const reply = (id: string): Part[] => [
    { type: "text-start", id },
    { type: "text-delta", id, delta: "Hello" },
    { type: "text-end", id },
    finish("stop"),
  ];
  /** Fails its first `failures` calls, then answers. */
  function flaky(modelId: string, failures: number, streams = [reply("t")]) {
    const fails = () => {
      if (failures-- > 0) throw busy;
    };
    return traced(
      new MockLanguageModelV4({
        modelId,
        doGenerate: async () => {
          fails();
          return {
            content: [{ type: "text", text: "Hello" }],
            finishReason: { unified: "stop", raw: undefined },
            usage,
            warnings: [],
          };
        },
        doStream: async () => {
          fails();
          return {
            stream: simulateReadableStream({ chunks: streams.shift()! }),
          };
        },
      }),
      query,
    );
  }
  const moved = {
    name: "chat",
    from: MODEL,
    to: SONNET,
    reason: "AI_APICallError 529",
    calls: 1,
  };
  const ask = { prompt: "Hi", maxRetries: 0 };

  test("counts a call that moved, without the error's message", async () => {
    const model = chain([flaky(MODEL, 2), flaky(SONNET, 0)]);
    await withTrace(chat, async () => {
      await generateText({ ...ask, model });
      await generateText({ ...ask, model });
      // The first model is back.
      await generateText({ ...ask, model });
    });

    const found = await failovers(query, 24);
    expect(found).toEqual([{ ...moved, calls: 2 }]);
    expect(JSON.stringify(found)).not.toContain(SECRET);
    expect(await rows()).toHaveLength(5);
  });

  test("is empty when the first model answers", async () => {
    const model = chain([flaky(MODEL, 0), flaky(SONNET, 0)]);
    await withTrace(chat, () => generateText({ ...ask, model }));
    expect(await failovers(query, 24)).toEqual([]);
  });

  test("names the model just before, when 2 fail", async () => {
    const model = chain([flaky("a", 1), flaky("b", 1), flaky("c", 0)]);
    await withTrace(chat, () => generateText({ ...ask, model }));
    expect(await failovers(query, 24)).toEqual([
      { ...moved, from: "a", to: "b" },
      { ...moved, from: "b", to: "c" },
    ]);
  });

  test("counts only the step of a stream that moved", async () => {
    const call: Part[] = [
      { type: "tool-call", toolCallId: "a", toolName: "look", input: "{}" },
      finish("tool-calls"),
    ];
    const model = chain([flaky(MODEL, 1), flaky(SONNET, 0, [call])]);
    const streamed = withTrace(chat, () =>
      streamText({
        ...ask,
        model,
        tools: {
          look: tool({ inputSchema: z.object({}), execute: async () => "ok" }),
        },
        stopWhen: isStepCount(5),
      }),
    );

    expect(await streamed.text).toBe("Hello");
    expect(await rows()).toMatchObject([
      { ...chat, model: MODEL, ok: false },
      { ...chat, model: SONNET, ok: true },
      { ...chat, model: MODEL, ok: true },
    ]);
    expect(await failovers(query, 24)).toEqual([moved]);
  });

  test("keeps who the call is for when it starts outside a context", async () => {
    const model = withTrace(chat, () =>
      chain([flaky(MODEL, 1), flaky(SONNET, 0)]),
    );
    await generateText({ ...ask, model });
    expect(await rows()).toMatchObject([chat, chat]);
    expect(await failovers(query, 24)).toEqual([moved]);
  });

  test("leaves out older calls", async () => {
    await recordTrace(query, trace({ fallbackFrom: "a", fallbackReason: "b" }));
    await query("update traces set at = now() - interval '25 hours'");
    expect(await failovers(query, 24)).toEqual([]);
  });
});

const trace = (changes: Partial<Trace>): Trace => ({
  tenant: "ana",
  name: "chat",
  model: MODEL,
  input: 100,
  output: 10,
  cached: 0,
  dollars: 1,
  ms: 100,
  ok: true,
  error: null,
  ...changes,
});

describe("traceSummary", () => {
  test("adds up the calls", async () => {
    const one = "workbot/system@1";
    const two = "workbot/system@2";
    for (const changes of [
      { prompt: one, cached: 40, ms: 100 },
      { prompt: one, cached: 60, ms: 300 },
      { prompt: two, tenant: "ben", dollars: 5, ms: 200.4 },
      { tenant: "ben", ok: false, error: "Error 500", dollars: 0, ms: null },
    ]) {
      await recordTrace(query, trace(changes));
    }

    const { latest, ...summary } = await traceSummary(query, 24);
    expect(summary).toEqual({
      calls: 4,
      errors: 1,
      dollars: 7,
      cached: 100,
      p50: 200,
      p95: expect.closeTo(290),
      tenants: [
        { tenant: "ben", calls: 2, dollars: 5 },
        { tenant: "ana", calls: 2, dollars: 2 },
      ],
      prompts: [
        { prompt: one, calls: 2, dollars: 2, p50: 200, p95: 290 },
        { prompt: two, calls: 1, dollars: 5, p50: 200, p95: 200 },
      ],
    });
    expect(latest).toHaveLength(4);
    expect(latest[0]).toEqual({
      ...trace({ tenant: "ben", ok: false, error: "Error 500", dollars: 0 }),
      ms: null,
      prompt: undefined,
      id: expect.any(String),
      at: expect.any(Date),
    });
    expect(latest[3]).toMatchObject({ prompt: one, ms: 100 });
  });

  test("leaves out calls older than the window", async () => {
    await recordTrace(query, trace({}));
    await query("update traces set at = now() - interval '2 hours'");
    await recordTrace(query, trace({ tenant: "ben" }));

    expect((await traceSummary(query, 1)).calls).toBe(1);
    expect((await traceSummary(query, 3)).calls).toBe(2);
  });

  test("lists the newest 50", async () => {
    // One moment for all, so the ids decide; past 9, text order would be wrong.
    await query(
      `insert into traces (tenant, name, model, input, output, cached, dollars, ok)
       select 't' || n, 'chat', 'm', 0, 0, 0, 0, true
       from generate_series(1, 60) as n order by n`,
    );
    const { latest } = await traceSummary(query, 1);
    expect(latest.map(({ tenant }) => tenant)).toEqual(
      Array.from({ length: 50 }, (_, i) => `t${60 - i}`),
    );
  });

  test("is all zeros without calls", async () => {
    expect(await traceSummary(query, 24)).toEqual({
      calls: 0,
      errors: 0,
      dollars: 0,
      cached: 0,
      p50: null,
      p95: null,
      tenants: [],
      prompts: [],
      latest: [],
    });
  });
});

describe("spend", () => {
  const since = new Date(Date.now() - 60_000);
  const context = { tenant: "routes", name: "triage" };

  test("adds up only the calls of its tenant, name and prompt", async () => {
    for (const changes of [
      { ...context, ms: 100 },
      { ...context, ms: 300, dollars: 2 },
      { ...context, ms: null, dollars: 0, ok: false, error: "Error 500" },
      { ...context, prompt: "workbot/system@1", dollars: 10 },
      { ...context, name: "judge", dollars: 20 },
      { ...context, tenant: "ana", dollars: 40 },
    ]) {
      await recordTrace(query, trace(changes));
    }

    expect(await spend(query, context, since)).toEqual({
      calls: 3,
      dollars: 3,
      p95: expect.closeTo(290),
    });
    expect(
      await spend(query, { ...context, prompt: "workbot/system@1" }, since),
    ).toEqual({ calls: 1, dollars: 10, p95: 100 });
  });

  test("counts from the moment on, that moment included", async () => {
    await recordTrace(query, trace({ ...context, dollars: 5 }));
    await recordTrace(query, trace(context));
    await query("update traces set at = $1 where dollars = 5", [
      new Date(since.getTime() - 1),
    ]);
    await query("update traces set at = $1 where dollars = 1", [since]);

    expect((await spend(query, context, since)).dollars).toBe(1);
  });

  test("is zeros without calls", async () => {
    expect(await spend(query, context, since)).toEqual({
      calls: 0,
      dollars: 0,
      p95: null,
    });
  });
});

test("only a rehearsed outage keeps its message", () => {
  expect(errorLabel(new SimulatedOutage("anthropic"))).toBe(
    "Simulated outage of anthropic",
  );
  // The same words in a real error's message could come from anyone.
  const real = new APICallError({
    message: `Simulated outage of ${SECRET}`,
    url: "http://localhost",
    requestBodyValues: {},
    statusCode: 503,
  });
  expect(errorLabel(real)).toBe("AI_APICallError 503");
});
