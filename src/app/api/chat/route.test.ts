import { simulateReadableStream, type UIMessageChunk } from "ai";
import { MockLanguageModelV4 } from "ai/test";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import { chatModel } from "@/lib/chat";
import { SYSTEM_PROMPT } from "@/lib/system-prompt";

import { maxDuration, POST } from "./route";
import { ErrorResponseSchema } from "./types";

vi.mock("@/lib/chat", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/chat")>()),
  chatModel: vi.fn(),
}));

type StreamResult = Awaited<ReturnType<MockLanguageModelV4["doStream"]>>;
type Part = StreamResult["stream"] extends ReadableStream<infer P> ? P : never;

const usage = {
  inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: 1, text: 1, reasoning: 0 },
};

function step(reason: "stop" | "tool-calls", ...chunks: Part[]): StreamResult {
  return {
    stream: simulateReadableStream({
      chunks: [
        ...chunks,
        {
          type: "finish",
          finishReason: { unified: reason, raw: undefined },
          usage,
        },
      ],
    }),
  };
}

function says(text: string) {
  return step(
    "stop",
    { type: "text-start", id: "t" },
    { type: "text-delta", id: "t", delta: text },
    { type: "text-end", id: "t" },
  );
}

function calls(toolName: string, input: object) {
  return step("tool-calls", {
    type: "tool-call",
    toolCallId: "call-1",
    toolName,
    input: JSON.stringify(input),
  });
}

/** Makes the route use a fake model that gives these replies in order. */
function reply(...steps: StreamResult[]) {
  const model = new MockLanguageModelV4({ doStream: steps });
  vi.mocked(chatModel).mockReturnValue(model);
  return model;
}

const user = (text: string) => ({
  id: "m1",
  role: "user",
  parts: [{ type: "text", text }],
});

function post(body: unknown, init: RequestInit = {}) {
  return POST(
    new Request("http://localhost/api/chat", {
      method: "POST",
      body: typeof body === "string" ? body : JSON.stringify(body),
      ...init,
    }),
  );
}

async function chunks(response: Response): Promise<UIMessageChunk[]> {
  expect(response.status).toBe(200);
  const lines = (await response.text()).split("\n\n").filter(Boolean);
  expect(lines.pop()).toBe("data: [DONE]");
  return lines.map((line) => JSON.parse(line.replace(/^data: /, "")));
}

async function errorOf(response: Response, status: number) {
  expect(response.status).toBe(status);
  return ErrorResponseSchema.parse(await response.json()).error;
}

beforeEach(() => {
  vi.mocked(chatModel).mockReset();
});

afterEach(() => {
  vi.restoreAllMocks();
});

test("a reply may take 60 seconds", () => {
  expect(maxDuration).toBe(60);
});

describe("POST /api/chat streams", () => {
  test("a text reply as a UI message stream", async () => {
    const model = reply(says("Hello"));
    // DefaultChatTransport also sends trigger and messageId.
    const response = await post({
      id: "c1",
      messages: [user("Hi")],
      trigger: "submit-message",
      messageId: "m1",
    });

    expect(response.headers.get("content-type")).toContain("text/event-stream");
    expect(response.headers.get("x-vercel-ai-ui-message-stream")).toBe("v1");
    const parts = await chunks(response);
    expect(parts.map((part) => part.type)).toEqual([
      "start",
      "start-step",
      "text-start",
      "text-delta",
      "text-end",
      "finish-step",
      "finish",
    ]);
    expect(parts).toContainEqual(
      expect.objectContaining({ type: "text-delta", delta: "Hello" }),
    );

    const [call] = model.doStreamCalls;
    expect(call.prompt[0]).toMatchObject({
      role: "system",
      content: SYSTEM_PROMPT,
    });
    expect(call.maxOutputTokens).toBe(1024);
    // web_search needs BRAVE_SEARCH_KEY.
    expect(call.tools?.map((tool) => tool.name)).toEqual([
      "calculator",
      "read_url",
      "save_note",
    ]);
  });

  test("a tool call, its result, then the answer", async () => {
    const model = reply(
      calls("calculator", { expression: "6 * 7" }),
      says("42"),
    );
    const parts = await chunks(
      await post({ id: "c1", messages: [user("6 * 7?")] }),
    );

    expect(parts).toContainEqual(
      expect.objectContaining({
        type: "tool-input-available",
        toolName: "calculator",
        input: { expression: "6 * 7" },
      }),
    );
    expect(parts).toContainEqual(
      expect.objectContaining({ type: "tool-output-available", output: "42" }),
    );
    expect(model.doStreamCalls).toHaveLength(2);
  });

  test("a failed tool's own message", async () => {
    reply(calls("calculator", { expression: "1 / 0" }), says("Sorry"));
    const parts = await chunks(
      await post({ id: "c1", messages: [user("1 / 0?")] }),
    );
    expect(parts).toContainEqual(
      expect.objectContaining({
        type: "tool-output-error",
        errorText: expect.stringContaining("calculator failed: The result"),
      }),
    );
  });

  test("a masked provider error, logged on the server", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.mocked(chatModel).mockReturnValue(
      new MockLanguageModelV4({
        doStream: async () => {
          throw new Error("secret detail");
        },
      }),
    );
    const parts = await chunks(
      await post({ id: "c1", messages: [user("Hi")] }),
    );
    expect(parts).toContainEqual({
      type: "error",
      errorText: "An error occurred.",
    });
    expect(JSON.stringify(parts)).not.toContain("secret detail");
    expect(log).toHaveBeenCalledWith("Chat stream failed:", "secret detail");
  });

  test("at most 8 steps", async () => {
    const model = reply(
      ...Array.from({ length: 9 }, () =>
        calls("calculator", { expression: "1 + 1" }),
      ),
    );
    await chunks(await post({ id: "c1", messages: [user("Loop")] }));
    expect(model.doStreamCalls).toHaveLength(8);
  });

  test("with the request's abort signal, so Stop ends the model call", async () => {
    const model = reply(says("Hello"));
    const controller = new AbortController();
    await chunks(
      await post(
        { id: "c1", messages: [user("Hi")] },
        { signal: controller.signal },
      ),
    );
    const { abortSignal } = model.doStreamCalls[0];
    expect(abortSignal?.aborted).toBe(false);
    controller.abort();
    expect(abortSignal?.aborted).toBe(true);
  });

  test("on from a reply with the parts Claude really sends", async () => {
    const model = reply(says("You're welcome"));
    const answer = {
      id: "m2",
      role: "assistant",
      parts: [
        { type: "step-start" },
        { type: "custom", kind: "anthropic.message_start" },
        { type: "reasoning", text: "", state: "done" },
        {
          type: "tool-calculator",
          toolCallId: "call-0",
          state: "output-available",
          input: { expression: "1 + 1" },
          output: "2",
        },
        { type: "step-start" },
        { type: "text", text: "2", state: "done" },
      ],
    };
    await chunks(
      await post({
        id: "c1",
        messages: [user("1 + 1?"), answer, user("Thanks")],
      }),
    );
    expect(model.doStreamCalls).toHaveLength(1);
  });

  test("on after a reply that was stopped during a tool call", async () => {
    const model = reply(says("Hello"));
    const stopped = {
      id: "m2",
      role: "assistant",
      parts: [
        { type: "step-start" },
        {
          type: "tool-calculator",
          toolCallId: "call-0",
          state: "input-available",
          input: { expression: "1 + 1" },
        },
      ],
    };
    await chunks(
      await post({ id: "c1", messages: [user("1 + 1?"), stopped, user("Hi")] }),
    );
    expect(JSON.stringify(model.doStreamCalls[0].prompt)).not.toContain(
      "call-0",
    );
  });
});

describe("POST /api/chat refuses", () => {
  const text = [{ type: "text", text: "Hi" }];
  const toolPart = { type: "tool-calculator", toolCallId: "call-1" };

  test.each([
    ["a body that is not JSON", "{", "Body must be JSON."],
    ["a body that is not an object", [], "Invalid input"],
    ["a body without an id", { messages: [user("Hi")] }, "Invalid id"],
    ["a body without messages", { id: "c1" }, "Invalid messages"],
    ["an empty list of messages", { id: "c1", messages: [] }, "messages"],
    [
      "a message without parts",
      { id: "c1", messages: [{ id: "m1", role: "user" }] },
      "Invalid messages[0].parts",
    ],
    [
      "a system message",
      { id: "c1", messages: [{ id: "m1", role: "system", parts: text }] },
      "Invalid messages[0].role",
    ],
    [
      "a file part, whose URL the server would fetch",
      {
        id: "c1",
        messages: [
          {
            id: "m1",
            role: "user",
            parts: [
              { type: "file", mediaType: "text/plain", url: "http://10.0.0.1" },
            ],
          },
        ],
      },
      "Invalid messages[0].parts[0]",
    ],
    [
      "a tool part with the wrong input",
      {
        id: "c1",
        messages: [
          {
            id: "m1",
            role: "assistant",
            parts: [{ ...toolPart, state: "input-available", input: {} }],
          },
        ],
      },
      "Invalid messages[0].parts[0].input.expression",
    ],
    [
      "a tool approval",
      {
        id: "c1",
        messages: [
          {
            id: "m1",
            role: "assistant",
            parts: [
              {
                ...toolPart,
                state: "approval-responded",
                input: { expression: "1" },
                approval: { id: "a1", approved: true },
              },
            ],
          },
        ],
      },
      "approvals",
    ],
    [
      "a conversation that ends with a reply",
      { id: "c1", messages: [{ id: "m1", role: "assistant", parts: text }] },
      "last one must be from the user",
    ],
  ])("%s, naming the failure", async (_name, body, error) => {
    expect(await errorOf(await post(body), 400)).toContain(error);
    expect(chatModel).not.toHaveBeenCalled();
  });

  test("a body over 256 KB", async () => {
    const big = { id: "c1", messages: [user("x".repeat(256 * 1024))] };
    expect(await errorOf(await post(big), 413)).toContain("256 KB");
    // The header alone is enough.
    const declared = await post("{}", {
      headers: { "Content-Length": String(256 * 1024 + 1) },
    });
    expect(declared.status).toBe(413);
  });
});
