import type Anthropic from "@anthropic-ai/sdk";
import type OpenAI from "openai";
import { describe, expect, test, vi } from "vitest";
import { z } from "zod";

import {
  anthropic,
  costOf,
  MAX_ROUNDS,
  openai,
  openaiTool,
  priceOf,
  type Completion,
  type Provider,
  type ToolCall,
} from "./providers";
import { tool } from "./tool";

type AnthropicEvent = Anthropic.RawMessageStreamEvent;
type OpenAIEvent = OpenAI.Responses.ResponseStreamEvent;

/**
 * A fake fetch that answers the nth request with the nth SSE stream, and the
 * last stream once they run out. One stream answers every request.
 */
function fakeFetch(...streams: { type: string }[][]) {
  let n = 0;
  return vi.fn<typeof fetch>(async () => {
    const events = streams[Math.min(n++, streams.length - 1)];
    const body = events
      .map((e) => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`)
      .join("");
    return new Response(body, {
      status: 200,
      headers: { "content-type": "text/event-stream" },
    });
  });
}

async function requestBody(fetchMock: ReturnType<typeof fakeFetch>, n = 0) {
  const init = fetchMock.mock.calls[n][1];
  return JSON.parse(String(init?.body));
}

// tool() wraps run, so the tests watch the function inside.
const runDouble = vi.fn(async ({ n }: { n: number }) => String(n * 2));
const double = tool({
  name: "double",
  access: "public",
  description: "Doubles a number. Call it to double any number, e.g. 21.",
  input: z.object({ n: z.number() }),
  run: runDouble,
});

// The input-mode JSON Schema Anthropic gets; OpenAI's strict tools also need
// additionalProperties: false.
const doubleSchema = {
  type: "object",
  properties: { n: { type: "number" } },
  required: ["n"],
};
const strictDoubleSchema = { ...doubleSchema, additionalProperties: false };

const completion: Completion = {
  model: "test-model",
  system: "Be brief.",
  messages: [
    { role: "user", content: "Hi" },
    { role: "assistant", content: "Hello." },
    { role: "user", content: "What colour is the sky?" },
  ],
  maxTokens: 100,
};

async function run(provider: Provider, c: Completion = completion) {
  const texts: string[] = [];
  const calls: ToolCall[] = [];
  const usage = await provider.stream(c, {
    text: (text) => texts.push(text),
    tool: (call) => calls.push(call),
  });
  return { texts, calls, usage };
}

function anthropicEvents(
  finalInputTokens: number | null = null,
): AnthropicEvent[] {
  const textDelta = (text: string): AnthropicEvent => ({
    type: "content_block_delta",
    index: 0,
    delta: { type: "text_delta", text },
  });
  return [
    {
      type: "message_start",
      message: {
        id: "msg_1",
        type: "message",
        role: "assistant",
        model: "test-model",
        content: [],
        stop_reason: null,
        stop_sequence: null,
        usage: { input_tokens: 21, output_tokens: 1 },
      } as unknown as Anthropic.Message,
    },
    {
      type: "content_block_start",
      index: 0,
      content_block: { type: "text", text: "", citations: null },
    },
    textDelta("The sky "),
    textDelta("is "),
    textDelta("blue."),
    { type: "content_block_stop", index: 0 },
    {
      type: "message_delta",
      delta: {
        container: null,
        stop_details: null,
        stop_reason: "end_turn",
        stop_sequence: null,
      },
      usage: {
        cache_creation_input_tokens: null,
        cache_read_input_tokens: null,
        input_tokens: finalInputTokens,
        output_tokens: 7,
        output_tokens_details: null,
        server_tool_use: null,
      },
    },
    { type: "message_stop" },
  ];
}

describe("anthropic", () => {
  test("lists claude-haiku-5-5 first, with prices", () => {
    const { models } = anthropic();
    expect(models[0]).toEqual({
      id: "claude-haiku-5-5",
      inputPrice: 0.1,
      outputPrice: 0.5,
      cacheRead: 0.1,
    });
  });

  test("streams text deltas in order, falling back to message_start for input tokens", async () => {
    const fetchMock = fakeFetch(anthropicEvents());
    const { texts, usage } = await run(
      anthropic({ apiKey: "test", fetch: fetchMock }),
    );
    expect(texts).toEqual(["The sky ", "is ", "blue."]);
    expect(usage).toMatchObject({ inputTokens: 21, outputTokens: 7 });
  });

  test("takes input tokens from message_delta when the final event reports them", async () => {
    const fetchMock = fakeFetch(anthropicEvents(25));
    const { usage } = await run(
      anthropic({ apiKey: "test", fetch: fetchMock }),
    );
    expect(usage).toMatchObject({ inputTokens: 25, outputTokens: 7 });
  });

  test("sends the Messages API fields, leaving out unset controls", async () => {
    const fetchMock = fakeFetch(anthropicEvents());
    await run(anthropic({ apiKey: "test", fetch: fetchMock }));
    expect(String(fetchMock.mock.calls[0][0])).toMatch(/\/v1\/messages$/);
    const body = await requestBody(fetchMock);
    expect(body).toMatchObject({
      model: "test-model",
      system: "Be brief.",
      messages: completion.messages,
      max_tokens: 100,
      stream: true,
      cache_control: { type: "ephemeral" },
    });
    expect(body).not.toHaveProperty("temperature");
    expect(body).not.toHaveProperty("output_config");
  });

  test("keeps message_start's cache counts when message_delta leaves them out", async () => {
    const events = anthropicEvents(5);
    const start = events[0] as Anthropic.RawMessageStartEvent;
    start.message.usage = {
      ...start.message.usage,
      cache_creation_input_tokens: 100,
      cache_read_input_tokens: 1000,
    };
    const { usage } = await run(
      anthropic({ apiKey: "test", fetch: fakeFetch(events) }),
    );
    expect(usage).toEqual({
      inputTokens: 1105,
      outputTokens: 7,
      cachedTokens: 1000,
      cacheWriteTokens: 100,
    });
  });

  test("counts cache writes and reads as input tokens", async () => {
    const events = anthropicEvents();
    const start = events[0] as Anthropic.RawMessageStartEvent;
    start.message.usage = {
      ...start.message.usage,
      input_tokens: 5,
      cache_creation_input_tokens: 100,
      cache_read_input_tokens: 1000,
    };
    const { usage } = await run(
      anthropic({ apiKey: "test", fetch: fakeFetch(events) }),
    );
    expect(usage).toEqual({
      inputTokens: 1105,
      outputTokens: 7,
      cachedTokens: 1000,
      cacheWriteTokens: 100,
    });
  });

  test("maps effort to output_config.effort and passes temperature when set", async () => {
    const fetchMock = fakeFetch(anthropicEvents());
    await run(anthropic({ apiKey: "test", fetch: fetchMock }), {
      ...completion,
      effort: "low",
      temperature: 0.2,
    });
    const body = await requestBody(fetchMock);
    expect(body.output_config).toEqual({ effort: "low" });
    expect(body.temperature).toBe(0.2);
  });

  test("makes no request until stream is called", () => {
    const fetchMock = fakeFetch(anthropicEvents());
    anthropic({ fetch: fetchMock });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

function openaiResponse(
  status: OpenAI.Responses.Response["status"],
  extra: Partial<OpenAI.Responses.Response> = {},
) {
  return {
    id: "resp_1",
    object: "response",
    model: "test-model",
    status,
    output: [],
    usage: {
      input_tokens: 30,
      input_tokens_details: { cached_tokens: 10, cache_write_tokens: 0 },
      output_tokens: 9,
      output_tokens_details: { reasoning_tokens: 0 },
      total_tokens: 39,
    },
    ...extra,
  } as unknown as OpenAI.Responses.Response;
}

function openaiEvents(final: OpenAIEvent): OpenAIEvent[] {
  const textDelta = (delta: string, n: number): OpenAIEvent => ({
    type: "response.output_text.delta",
    item_id: "msg_1",
    output_index: 0,
    content_index: 0,
    delta,
    logprobs: [],
    sequence_number: n,
  });
  return [
    {
      type: "response.created",
      response: openaiResponse("in_progress", { usage: undefined }),
      sequence_number: 0,
    },
    textDelta("The sky ", 1),
    textDelta("is ", 2),
    textDelta("blue.", 3),
    final,
  ];
}

describe("openai", () => {
  const completed: OpenAIEvent = {
    type: "response.completed",
    response: openaiResponse("completed"),
    sequence_number: 4,
  };

  test("lists gpt-5.4-mini first, with prices", () => {
    expect(openai().models[0]).toEqual({
      id: "gpt-5.4-mini",
      inputPrice: 0.75,
      outputPrice: 4.5,
      cacheRead: 1,
    });
  });

  test("streams text deltas in order and takes usage from response.completed", async () => {
    const fetchMock = fakeFetch(openaiEvents(completed));
    const { texts, usage } = await run(
      openai({ apiKey: "test", fetch: fetchMock }),
    );
    expect(texts).toEqual(["The sky ", "is ", "blue."]);
    expect(usage).toEqual({
      inputTokens: 30,
      outputTokens: 9,
      cachedTokens: 10,
    });
  });

  test("sends the Responses API fields, leaving out unset controls", async () => {
    const fetchMock = fakeFetch(openaiEvents(completed));
    await run(openai({ apiKey: "test", fetch: fetchMock }));
    expect(String(fetchMock.mock.calls[0][0])).toMatch(/\/responses$/);
    const body = await requestBody(fetchMock);
    expect(body).toMatchObject({
      model: "test-model",
      instructions: "Be brief.",
      input: completion.messages,
      max_output_tokens: 100,
      stream: true,
    });
    expect(body).not.toHaveProperty("temperature");
    expect(body).not.toHaveProperty("reasoning");
  });

  test("maps effort to reasoning.effort and passes temperature when set", async () => {
    const fetchMock = fakeFetch(openaiEvents(completed));
    await run(openai({ apiKey: "test", fetch: fetchMock }), {
      ...completion,
      effort: "high",
      temperature: 0.5,
    });
    const body = await requestBody(fetchMock);
    expect(body.reasoning).toEqual({ effort: "high" });
    expect(body.temperature).toBe(0.5);
  });

  test("still reports usage when the response is incomplete", async () => {
    const fetchMock = fakeFetch(
      openaiEvents({
        type: "response.incomplete",
        response: openaiResponse("incomplete", {
          incomplete_details: { reason: "max_output_tokens" },
        }),
        sequence_number: 4,
      }),
    );
    const { texts, usage } = await run(
      openai({ apiKey: "test", fetch: fetchMock }),
    );
    expect(texts.join("")).toBe("The sky is blue.");
    expect(usage).toEqual({
      inputTokens: 30,
      outputTokens: 9,
      cachedTokens: 10,
    });
  });

  test("throws the API message when the response fails", async () => {
    const fetchMock = fakeFetch(
      openaiEvents({
        type: "response.failed",
        response: openaiResponse("failed", {
          error: { code: "server_error", message: "The model crashed." },
        }),
        sequence_number: 4,
      }),
    );
    await expect(
      run(openai({ apiKey: "test", fetch: fetchMock })),
    ).rejects.toThrow("The model crashed.");
  });

  test("makes no request until stream is called", () => {
    const fetchMock = fakeFetch(openaiEvents(completed));
    openai({ fetch: fetchMock });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

/** An Anthropic stream that asks for tools: text, then one tool_use per call. */
function anthropicToolEvents(
  uses: { id: string; name: string; json: string }[],
  stopReason: "tool_use" | "max_tokens" = "tool_use",
): AnthropicEvent[] {
  const [start, , , , , , end] = anthropicEvents();
  return [
    start,
    {
      type: "content_block_start",
      index: 0,
      content_block: { type: "text", text: "", citations: null },
    },
    {
      type: "content_block_delta",
      index: 0,
      delta: { type: "text_delta", text: "Let me check. " },
    },
    { type: "content_block_stop", index: 0 },
    ...uses.flatMap((use, i): AnthropicEvent[] => [
      {
        type: "content_block_start",
        index: i + 1,
        content_block: {
          type: "tool_use",
          id: use.id,
          name: use.name,
          input: {},
        } as Anthropic.ToolUseBlock,
      },
      {
        type: "content_block_delta",
        index: i + 1,
        delta: { type: "input_json_delta", partial_json: use.json },
      },
      { type: "content_block_stop", index: i + 1 },
    ]),
    {
      ...(end as Anthropic.RawMessageDeltaEvent),
      delta: {
        container: null,
        stop_details: null,
        stop_reason: stopReason,
        stop_sequence: null,
      },
    },
    { type: "message_stop" },
  ];
}

describe("anthropic tool loop", () => {
  const withTools: Completion = { ...completion, tools: [double] };

  test("runs every call, answers in one user message in order, and sums usage", async () => {
    runDouble.mockClear();
    const fetchMock = fakeFetch(
      anthropicToolEvents([
        { id: "toolu_1", name: "double", json: '{"n": 21}' },
        { id: "toolu_2", name: "triple", json: '{"n": 1}' },
        { id: "toolu_3", name: "double", json: '{"n": "x"}' },
      ]),
      anthropicEvents(),
    );
    const { texts, calls, usage } = await run(
      anthropic({ apiKey: "test", fetch: fetchMock }),
      withTools,
    );

    expect(fetchMock).toHaveBeenCalledTimes(2);
    const first = await requestBody(fetchMock, 0);
    expect(first.tools).toEqual([
      {
        name: "double",
        description: double.description,
        input_schema: doubleSchema,
      },
    ]);

    const second = await requestBody(fetchMock, 1);
    expect(second.messages.slice(0, 3)).toEqual(completion.messages);
    expect(second.messages[3]).toMatchObject({
      role: "assistant",
      content: [
        { type: "text", text: "Let me check. " },
        { type: "tool_use", id: "toolu_1", name: "double", input: { n: 21 } },
        { type: "tool_use", id: "toolu_2", name: "triple", input: { n: 1 } },
        { type: "tool_use", id: "toolu_3", name: "double", input: { n: "x" } },
      ],
    });
    expect(second.messages[4]).toEqual({
      role: "user",
      content: [
        { type: "tool_result", tool_use_id: "toolu_1", content: "42" },
        {
          type: "tool_result",
          tool_use_id: "toolu_2",
          content: 'There is no tool named "triple". Available tools: double.',
          is_error: true,
        },
        {
          type: "tool_result",
          tool_use_id: "toolu_3",
          content: expect.stringMatching(/^Invalid input for double:/),
          is_error: true,
        },
      ],
    });
    expect(second.messages).toHaveLength(5);

    expect(runDouble).toHaveBeenCalledTimes(1);
    // Reported as each finishes, so in any order.
    expect(calls).toHaveLength(3);
    expect(calls).toContainEqual({
      name: "double",
      input: { n: 21 },
      result: "42",
      failed: false,
    });
    expect(calls).toContainEqual(
      expect.objectContaining({ name: "triple", failed: true }),
    );
    expect(calls).toContainEqual(
      expect.objectContaining({ input: { n: "x" }, failed: true }),
    );
    expect(texts.join("")).toBe("Let me check. The sky is blue.");
    expect(usage).toMatchObject({ inputTokens: 42, outputTokens: 14 });
  });

  test("sums the cache counts over the rounds", async () => {
    const cached = (events: Anthropic.RawMessageStreamEvent[]) => {
      const start = events[0] as Anthropic.RawMessageStartEvent;
      start.message.usage = {
        ...start.message.usage,
        input_tokens: 5,
        cache_creation_input_tokens: 100,
        cache_read_input_tokens: 1000,
      };
      return events;
    };
    const { usage } = await run(
      anthropic({
        apiKey: "test",
        fetch: fakeFetch(
          cached(
            anthropicToolEvents([
              { id: "toolu_1", name: "double", json: '{"n": 21}' },
            ]),
          ),
          cached(anthropicEvents()),
        ),
      }),
      withTools,
    );
    expect(usage).toMatchObject({
      inputTokens: 2210,
      cachedTokens: 2000,
      cacheWriteTokens: 200,
    });
  });

  test("puts a blank line between two rounds' text", async () => {
    const first = anthropicToolEvents([
      { id: "toolu_1", name: "double", json: '{"n": 1}' },
    ]).map((event) =>
      event.type === "content_block_delta" && event.delta.type === "text_delta"
        ? {
            ...event,
            delta: { type: "text_delta" as const, text: "Checking." },
          }
        : event,
    );
    const { texts } = await run(
      anthropic({
        apiKey: "test",
        fetch: fakeFetch(first, anthropicEvents()),
      }),
      withTools,
    );
    expect(texts.join("")).toBe("Checking.\n\nThe sky is blue.");
  });

  test("a call cut off by max_tokens runs nothing and ends the turn", async () => {
    runDouble.mockClear();
    const fetchMock = fakeFetch(
      anthropicToolEvents(
        [{ id: "toolu_1", name: "double", json: '{"n": 2' }],
        "max_tokens",
      ),
    );
    const { calls } = await run(
      anthropic({ apiKey: "test", fetch: fetchMock }),
      withTools,
    );
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(runDouble).not.toHaveBeenCalled();
    expect(calls).toEqual([]);
  });

  test(`stops after ${MAX_ROUNDS} requests, not running the last one's calls`, async () => {
    runDouble.mockClear();
    const fetchMock = fakeFetch(
      anthropicToolEvents([
        { id: "toolu_1", name: "double", json: '{"n": 1}' },
      ]),
    );
    const { usage } = await run(
      anthropic({ apiKey: "test", fetch: fetchMock }),
      withTools,
    );
    expect(fetchMock).toHaveBeenCalledTimes(MAX_ROUNDS);
    expect(runDouble).toHaveBeenCalledTimes(MAX_ROUNDS - 1);
    expect(usage).toMatchObject({
      inputTokens: 21 * MAX_ROUNDS,
      outputTokens: 7 * MAX_ROUNDS,
    });
  });

  test("sends no tools field without tools", async () => {
    const fetchMock = fakeFetch(anthropicEvents());
    await run(anthropic({ apiKey: "test", fetch: fetchMock }));
    expect(await requestBody(fetchMock)).not.toHaveProperty("tools");
  });
});

describe("openai tool loop", () => {
  const withTools: Completion = { ...completion, tools: [double] };
  const reasoning = {
    type: "reasoning",
    id: "rs_1",
    summary: [],
    encrypted_content: "opaque",
  };
  const functionCall = (call_id: string, args: string) => ({
    type: "function_call",
    id: `fc_${call_id}`,
    call_id,
    name: "double",
    arguments: args,
    status: "completed",
  });
  const finished = (
    type: "response.completed" | "response.incomplete",
    output: unknown[],
  ): OpenAIEvent[] => [
    {
      type,
      response: openaiResponse(
        type === "response.completed" ? "completed" : "incomplete",
        { output: output as OpenAI.Responses.ResponseOutputItem[] },
      ),
      sequence_number: 1,
    } as OpenAIEvent,
  ];
  const completed: OpenAIEvent = {
    type: "response.completed",
    response: openaiResponse("completed"),
    sequence_number: 4,
  };

  test("sends strict function tools, then the output items with function_call_output", async () => {
    runDouble.mockClear();
    const fetchMock = fakeFetch(
      finished("response.completed", [
        reasoning,
        functionCall("call_1", '{"n":21}'),
        functionCall("call_2", '{"n":"x"}'),
      ]),
      openaiEvents(completed),
    );
    const { texts, calls, usage } = await run(
      openai({ apiKey: "test", fetch: fetchMock }),
      withTools,
    );

    expect(fetchMock).toHaveBeenCalledTimes(2);
    const first = await requestBody(fetchMock, 0);
    expect(first.tools).toEqual([
      {
        type: "function",
        name: "double",
        description: double.description,
        parameters: strictDoubleSchema,
        strict: true,
      },
    ]);

    const second = await requestBody(fetchMock, 1);
    expect(second.input).toEqual([
      ...completion.messages,
      reasoning,
      functionCall("call_1", '{"n":21}'),
      functionCall("call_2", '{"n":"x"}'),
      { type: "function_call_output", call_id: "call_1", output: "42" },
      {
        type: "function_call_output",
        call_id: "call_2",
        output: expect.stringMatching(/^Invalid input for double:/),
      },
    ]);

    expect(runDouble).toHaveBeenCalledTimes(1);
    expect(calls).toHaveLength(2);
    expect(calls).toContainEqual(
      expect.objectContaining({ input: { n: 21 }, failed: false }),
    );
    expect(calls).toContainEqual(
      expect.objectContaining({ input: { n: "x" }, failed: true }),
    );
    expect(texts.join("")).toBe("The sky is blue.");
    expect(usage).toEqual({
      inputTokens: 60,
      outputTokens: 18,
      cachedTokens: 20,
    });
  });

  test("an incomplete response runs nothing and ends the turn", async () => {
    runDouble.mockClear();
    const fetchMock = fakeFetch(
      finished("response.incomplete", [functionCall("call_1", '{"n": 2')]),
    );
    const { calls } = await run(
      openai({ apiKey: "test", fetch: fetchMock }),
      withTools,
    );
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(runDouble).not.toHaveBeenCalled();
    expect(calls).toEqual([]);
  });

  test(`stops after ${MAX_ROUNDS} requests`, async () => {
    runDouble.mockClear();
    const fetchMock = fakeFetch(
      finished("response.completed", [functionCall("call_1", '{"n":1}')]),
    );
    const { usage } = await run(
      openai({ apiKey: "test", fetch: fetchMock }),
      withTools,
    );
    expect(fetchMock).toHaveBeenCalledTimes(MAX_ROUNDS);
    expect(runDouble).toHaveBeenCalledTimes(MAX_ROUNDS - 1);
    expect(usage.inputTokens).toBe(30 * MAX_ROUNDS);
  });

  test("arguments that aren't JSON come back as an error", async () => {
    const fetchMock = fakeFetch(
      finished("response.completed", [functionCall("call_1", "n=21")]),
      openaiEvents(completed),
    );
    const { calls } = await run(
      openai({ apiKey: "test", fetch: fetchMock }),
      withTools,
    );
    expect(calls[0]).toMatchObject({ input: "n=21", failed: true });
  });
});

describe("openaiTool", () => {
  test("every tool whose fields are all required is strict, with no extra properties", async () => {
    const { toolsFor } = await import("./tools");
    const tools = toolsFor("admin", {
      db: async () => [],
      braveKey: "k",
      github: { token: "t", repo: "acme/desk" },
    });
    // These have a default: the path of ls and grep, the others' dry_run.
    const loose = ["ls", "grep", "file_ticket", "comment_on_ticket"];
    for (const t of tools) {
      const param = openaiTool(t);
      if (loose.includes(t.name)) {
        expect(param.strict).toBe(false);
        continue;
      }
      expect(param.strict).toBe(true);
      expect(param.parameters).toMatchObject({ additionalProperties: false });
      const props = Object.keys(
        (param.parameters as { properties: object }).properties,
      );
      expect((param.parameters as { required: string[] }).required).toEqual(
        props,
      );
    }
  });

  test("a tool with an optional field is sent non-strict", () => {
    const param = openaiTool(
      tool({
        name: "greet",
        access: "public",
        description: "Greets someone, e.g. Ana.",
        input: z.object({ name: z.string(), title: z.string().optional() }),
        async run({ name }) {
          return name;
        },
      }),
    );
    expect(param.strict).toBe(false);
    expect(param.parameters).not.toHaveProperty("additionalProperties");
  });
});

describe("priceOf", () => {
  test("finds a model of either provider", () => {
    expect(priceOf("claude-haiku-5-5")).toEqual({
      id: "claude-haiku-5-5",
      inputPrice: 0.1,
      outputPrice: 0.5,
      cacheRead: 0.1,
    });
    for (const model of [...anthropic().models, ...openai().models]) {
      expect(priceOf(model.id)).toEqual(model);
    }
  });

  test("is undefined for a model without a listed price", () => {
    expect(priceOf("claude-unknown")).toBeUndefined();
  });
});

describe("costOf", () => {
  const usage = { inputTokens: 2_000_000, outputTokens: 1_000_000 };

  test("prices input and output tokens", () => {
    expect(costOf("claude-haiku-5-5", usage)).toBeCloseTo(0.7);
  });

  test.each([
    ["claude-haiku-5-5", 0.1 * (1 + 0.1 + 1.25)],
    ["claude-sonnet-5-5", 2 * (1 + 0.05 + 1.25)],
    ["claude-opus-5-5", 4 * (1 + 0.05 + 1.25)],
  ])("prices %s's cache reads and writes apart", (model, dollars) => {
    expect(
      costOf(model, {
        inputTokens: 3_000_000,
        outputTokens: 0,
        cachedTokens: 1_000_000,
        cacheWriteTokens: 1_000_000,
      }),
    ).toBeCloseTo(dollars);
  });

  test("prices OpenAI's cached tokens in full", () => {
    const input = { inputTokens: 1_000_000, outputTokens: 0 };
    expect(costOf("gpt-5.4", { ...input, cachedTokens: 900_000 })).toBeCloseTo(
      costOf("gpt-5.4", input),
    );
  });

  test("is 0 for a model without a listed price", () => {
    expect(costOf("claude-unknown", usage)).toBe(0);
  });
});
