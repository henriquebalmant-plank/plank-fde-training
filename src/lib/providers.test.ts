import type Anthropic from "@anthropic-ai/sdk";
import type OpenAI from "openai";
import { describe, expect, test, vi } from "vitest";

import { anthropic, openai, type Completion } from "./providers";

type AnthropicEvent = Anthropic.RawMessageStreamEvent;
type OpenAIEvent = OpenAI.Responses.ResponseStreamEvent;

/** A fake fetch that answers every request with one SSE stream of `events`. */
function fakeFetch(events: { type: string }[]) {
  const body = events
    .map((e) => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`)
    .join("");
  return vi.fn<typeof fetch>(
    async () =>
      new Response(body, {
        status: 200,
        headers: { "content-type": "text/event-stream" },
      }),
  );
}

async function requestBody(fetchMock: ReturnType<typeof fakeFetch>) {
  const init = fetchMock.mock.calls[0][1];
  return JSON.parse(String(init?.body));
}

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

async function run(
  provider: ReturnType<typeof anthropic>,
  c: Completion = completion,
) {
  const texts: string[] = [];
  const usage = await provider.stream(c, (text) => texts.push(text));
  return { texts, usage };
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
    });
  });

  test("streams text deltas in order, falling back to message_start for input tokens", async () => {
    const fetchMock = fakeFetch(anthropicEvents());
    const { texts, usage } = await run(
      anthropic({ apiKey: "test", fetch: fetchMock }),
    );
    expect(texts).toEqual(["The sky ", "is ", "blue."]);
    expect(usage).toEqual({ inputTokens: 21, outputTokens: 7 });
  });

  test("takes input tokens from message_delta when the final event reports them", async () => {
    const fetchMock = fakeFetch(anthropicEvents(25));
    const { usage } = await run(
      anthropic({ apiKey: "test", fetch: fetchMock }),
    );
    expect(usage).toEqual({ inputTokens: 25, outputTokens: 7 });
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
    });
    expect(body).not.toHaveProperty("temperature");
    expect(body).not.toHaveProperty("output_config");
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
      input_tokens_details: { cached_tokens: 0, cache_write_tokens: 0 },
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
    });
  });

  test("streams text deltas in order and takes usage from response.completed", async () => {
    const fetchMock = fakeFetch(openaiEvents(completed));
    const { texts, usage } = await run(
      openai({ apiKey: "test", fetch: fetchMock }),
    );
    expect(texts).toEqual(["The sky ", "is ", "blue."]);
    expect(usage).toEqual({ inputTokens: 30, outputTokens: 9 });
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
    expect(usage).toEqual({ inputTokens: 30, outputTokens: 9 });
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
