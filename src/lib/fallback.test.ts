import { APICallError, generateText, streamText } from "ai";
import { MockLanguageModelV4, simulateReadableStream } from "ai/test";
import { describe, expect, test } from "vitest";

import { answeredBy, chain, outage, SimulatedOutage } from "./fallback";

type StreamResult = Awaited<ReturnType<MockLanguageModelV4["doStream"]>>;
type Part = StreamResult["stream"] extends ReadableStream<infer P> ? P : never;

const usage = {
  inputTokens: { total: 10, noCache: 10, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: 5, text: 5, reasoning: 0 },
};

function answering(modelId: string) {
  const parts: Part[] = [
    { type: "text-start", id: "t" },
    { type: "text-delta", id: "t", delta: modelId },
    { type: "text-end", id: "t" },
    {
      type: "finish",
      finishReason: { unified: "stop", raw: undefined },
      usage,
    },
  ];
  return new MockLanguageModelV4({
    modelId,
    doGenerate: async () => ({
      content: [{ type: "text", text: modelId }],
      finishReason: { unified: "stop", raw: undefined },
      usage,
      warnings: [],
    }),
    doStream: async () => ({
      stream: simulateReadableStream({ chunks: parts }),
    }),
  });
}

/** An error as the provider adapters make it: the status sets isRetryable. */
const refusal = (statusCode: number) =>
  new APICallError({
    message: `Status ${statusCode}`,
    url: "http://localhost",
    requestBodyValues: {},
    statusCode,
  });

function failing(modelId: string, error: unknown) {
  const fail = async () => {
    throw error;
  };
  return new MockLanguageModelV4({ modelId, doGenerate: fail, doStream: fail });
}

const ask = { prompt: "Hi", maxRetries: 0 };
const quiet = { onError: () => {} };

describe("chain", () => {
  test.each([503, 429])(
    "moves on after a %i, with the same call",
    async (s) => {
      const first = failing("first", refusal(s));
      const second = answering("second");
      const model = chain([first, second]);

      expect((await generateText({ ...ask, model })).text).toBe("second");
      expect(await streamText({ ...ask, model }).text).toBe("second");
      expect(second.doGenerateCalls).toEqual(first.doGenerateCalls);
      expect(second.doStreamCalls).toEqual(first.doStreamCalls);
    },
  );

  test.each([400, 401])("fails at once on a %i", async (status) => {
    const second = answering("second");
    const model = chain([failing("first", refusal(status)), second]);

    await expect(generateText({ ...ask, model })).rejects.toThrow(
      `Status ${status}`,
    );
    await expect(
      streamText({ ...ask, ...quiet, model }).text,
    ).rejects.toThrow();
    expect(second.doGenerateCalls).toHaveLength(0);
    expect(second.doStreamCalls).toHaveLength(0);
  });

  test("doesn't move on from an error that isn't the provider's", async () => {
    const second = answering("second");
    const model = chain([failing("first", new TypeError("a bug")), second]);

    await expect(generateText({ ...ask, model })).rejects.toThrow("a bug");
    expect(second.doGenerateCalls).toHaveLength(0);
  });

  test("doesn't move on once the call is aborted", async () => {
    const controller = new AbortController();
    const abortThenFail = async () => {
      controller.abort();
      throw refusal(503);
    };
    const first = new MockLanguageModelV4({
      doGenerate: abortThenFail,
      doStream: abortThenFail,
    });
    const second = answering("second");
    const model = chain([first, second]);
    const params = { prompt: [], abortSignal: controller.signal };

    await expect(model.doGenerate(params)).rejects.toThrow("Status 503");
    await expect(model.doStream(params)).rejects.toThrow("Status 503");
    expect(second.doGenerateCalls).toHaveLength(0);
    expect(second.doStreamCalls).toHaveLength(0);
  });

  test("doesn't move on once a stream has started", async () => {
    const started: Part[] = [
      { type: "text-start", id: "t" },
      { type: "text-delta", id: "t", delta: "Half a re" },
      { type: "error", error: refusal(503) },
    ];
    const first = new MockLanguageModelV4({
      doStream: async () => ({
        stream: simulateReadableStream({ chunks: started }),
      }),
    });
    const second = answering("second");
    const errors: unknown[] = [];
    const { textStream } = streamText({
      ...ask,
      model: chain([first, second]),
      onError: ({ error }) => void errors.push(error),
    });

    let text = "";
    for await (const delta of textStream) text += delta;
    expect(text).toBe("Half a re");
    expect(errors).toHaveLength(1);
    expect(second.doStreamCalls).toHaveLength(0);
  });

  test("tries every model in order, then throws the last error", async () => {
    const models = [503, 429, 500].map((s) => failing(`m${s}`, refusal(s)));

    await expect(
      generateText({ ...ask, model: chain(models) }),
    ).rejects.toThrow("Status 500");
    for (const model of models) expect(model.doGenerateCalls).toHaveLength(1);
  });

  test("stops at the first model that answers and has its id", async () => {
    const second = answering("second");
    const model = chain([answering("first"), second]);

    expect(model.modelId).toBe("first");
    expect((await generateText({ ...ask, model })).text).toBe("first");
    expect(second.doGenerateCalls).toHaveLength(0);
  });
});

describe("answeredBy", () => {
  const first = "claude-haiku-5-5";

  test.each([
    ["claude-sonnet-5-5", "claude-sonnet-5-5"],
    ["claude-sonnet-5-5-20260901", "claude-sonnet-5-5"],
    // The longest match: this one also starts with "gpt-5.4".
    ["gpt-5.4-nano-2026-03-17", "gpt-5.4-nano"],
    ["gpt-5.4-2026-03-05", "gpt-5.4"],
    ["someone-elses-model", first],
    [undefined, first],
  ])("prices %s as %s", (answered, listed) => {
    expect(answeredBy(answered, first)).toBe(listed);
  });
});

describe("outage", () => {
  test.each(["anthropic", "claude-haiku-5-5"])(
    "of %s fails each call with a 503 before the model is called",
    async (name) => {
      const inner = answering("claude-haiku-5-5");
      const model = outage(inner, "anthropic", name);

      for (const call of [model.doGenerate, model.doStream]) {
        const error = await Promise.resolve(call({ prompt: [] })).catch(
          (e: unknown) => e,
        );
        expect(error).toBeInstanceOf(SimulatedOutage);
        expect(error).toMatchObject({
          message: `Simulated outage of ${name}`,
          statusCode: 503,
          isRetryable: true,
        });
      }
      expect(inner.doGenerateCalls).toHaveLength(0);
      expect(inner.doStreamCalls).toHaveLength(0);
    },
  );

  test.each([undefined, "", "openai", "claude-sonnet-5-5"])(
    "of %j leaves the model alone",
    (name) => {
      const model = answering("claude-haiku-5-5");
      expect(outage(model, "anthropic", name)).toBe(model);
    },
  );

  test("of one model is covered by the next in the chain", async () => {
    const model = chain(
      ["claude-haiku-5-5", "claude-sonnet-5-5"].map((id) =>
        outage(answering(id), "anthropic", "claude-haiku-5-5"),
      ),
    );
    expect((await generateText({ ...ask, model })).text).toBe(
      "claude-sonnet-5-5",
    );
  });
});
