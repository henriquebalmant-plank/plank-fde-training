import { APICallError, simulateReadableStream, type UIMessageChunk } from "ai";
import { MockLanguageModelV4 } from "ai/test";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import * as auth from "@/lib/auth";
import { query } from "@/lib/db";
import { chain, outage } from "@/lib/fallback";
import { takeTraces } from "@/lib/fixtures/traces";
import * as memory from "@/lib/memory";
import { modelFor } from "@/lib/models";
import * as prompts from "@/lib/prompts";
import { SYSTEM_PROMPT } from "@/lib/system-prompt";
import { traced } from "@/lib/tracing";

import { maxDuration, POST } from "./route";
import { ErrorResponseSchema } from "./types";

vi.mock("@/lib/models", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/models")>()),
  modelFor: vi.fn(),
}));

// A ticketing system, so an agent's tools include the ticket ones. No test
// lets one through to it.
vi.mock("@/lib/config", async (importOriginal) => {
  const { config } = await importOriginal<typeof import("@/lib/config")>();
  return {
    config: { ...config, github: { token: "test", repo: "acme/desk" } },
  };
});

// The visitor cookie, and what after() was given to run: outside Next.js there
// is no request to read cookies from or to wait for.
const request = vi.hoisted(() => ({
  visitor: undefined as string | undefined,
  after: [] as (() => Promise<void>)[],
}));
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: () => request.visitor && { value: request.visitor },
  }),
}));
vi.mock("next/server", () => ({
  after: (task: () => Promise<void>) => request.after.push(task),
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
  vi.mocked(modelFor).mockImplementation(() => traced(model, query));
  return model;
}

const SENTENCE =
  "WorkBot cannot reach its model right now. Try again in a minute.";

/** A model whose provider is down, as its adapter reports it. */
function down(modelId: string) {
  const fail = async () => {
    throw new APICallError({
      message: "secret detail",
      url: "http://localhost",
      requestBodyValues: {},
      statusCode: 503,
      // The SDK tries the chain 3 times: without a wait between them here.
      responseHeaders: { "retry-after-ms": "0" },
    });
  };
  return new MockLanguageModelV4({ modelId, doGenerate: fail, doStream: fail });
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
  // Every test starts with full rate-limit buckets (src/lib/rate-limit.ts).
  delete (globalThis as { __workbotBuckets?: unknown }).__workbotBuckets;
  vi.mocked(modelFor).mockReset();
  request.visitor = undefined;
  request.after = [];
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
    expect(vi.mocked(modelFor).mock.calls).toEqual([["summarize"], ["chat"]]);
    expect(parts).toContainEqual(
      expect.objectContaining({ type: "text-delta", delta: "Hello" }),
    );

    const [call] = model.doStreamCalls;
    expect(call.prompt[0]).toMatchObject({
      role: "system",
      content: SYSTEM_PROMPT,
    });
    expect(call.maxOutputTokens).toBe(1024);
    expect(call.tools?.map((tool) => tool.name)).toEqual([
      "calculator",
      "find",
      "ls",
      "cat",
      "grep",
      "read_url",
    ]);
  });

  test("read_url answers from the visitor's stale page, and replaces it after the response", async () => {
    request.visitor = "0b6c2f4e-5d1a-4c8e-9f3b-7a2d6e1c4b58";
    await query(
      `insert into cache (caller, key, value, fetched_at)
       values ($1, 'read_url:https://example.com/', $2, now() - interval '2 hours')`,
      [request.visitor, { value: "Kept text" }],
    );
    reply(calls("read_url", { url: "https://example.com/" }), says("Read"));
    const parts = await chunks(
      await post({ id: "c1", messages: [user("Read example.com")] }),
    );
    expect(parts).toContainEqual(
      expect.objectContaining({
        type: "tool-output-available",
        output: expect.stringMatching(/^As of [^]*Kept text/),
      }),
    );
    // The replacement, then the visitor's memories. Neither runs here.
    expect(request.after).toHaveLength(2);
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

  test("one sentence for a provider error, logged on the server", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.mocked(modelFor).mockReturnValue(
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
      errorText: SENTENCE,
    });
    expect(JSON.stringify(parts)).not.toContain("secret detail");
    expect(log).toHaveBeenCalledWith("Chat stream failed:", "secret detail");
  });

  test("the reply of the next model when the first is down", async () => {
    const haiku = new MockLanguageModelV4({ modelId: "claude-haiku-5-5" });
    const sonnet = new MockLanguageModelV4({
      modelId: "claude-sonnet-5-5",
      doStream: async () => says("Hello"),
    });
    vi.mocked(modelFor).mockImplementation(() =>
      chain(
        [haiku, sonnet].map((model) =>
          traced(outage(model, "anthropic", "claude-haiku-5-5"), query),
        ),
      ),
    );
    await query("delete from traces");
    const parts = await chunks(
      await post({ id: "c1", messages: [user("Hi")] }),
    );

    expect(parts).toContainEqual(
      expect.objectContaining({ type: "text-delta", delta: "Hello" }),
    );
    expect(parts.map((part) => part.type)).not.toContain("error");
    expect(
      await query("select model, ok, error from traces order by id"),
    ).toEqual([
      {
        model: "claude-haiku-5-5",
        ok: false,
        error: "Simulated outage of claude-haiku-5-5",
      },
      { model: "claude-sonnet-5-5", ok: true, error: null },
    ]);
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

describe("POST /api/chat reads its prompt", () => {
  const hello = { id: "c1", messages: [user("Hi")] };
  const systemOf = (model: MockLanguageModelV4) =>
    model.doStreamCalls[0].prompt.filter(({ role }) => role === "system");

  beforeEach(async () => {
    await query("delete from prompts");
  });

  test("from the database, seeded from the code and marked for caching", async () => {
    const model = reply(says("Hello"));
    await chunks(await post(hello));
    // One block: an empty second one would be rejected by the API.
    expect(systemOf(model)).toEqual([
      {
        role: "system",
        content: SYSTEM_PROMPT,
        providerOptions: {
          anthropic: { cacheControl: { type: "ephemeral" } },
        },
      },
    ]);
    expect(await prompts.versions(query, prompts.SYSTEM)).toMatchObject([
      { version: 1, text: SYSTEM_PROMPT, share: 100 },
    ]);
  });

  test("in the version that has the traffic", async () => {
    await prompts.seedPrompt(query, prompts.SYSTEM, SYSTEM_PROMPT);
    await prompts.addVersion(query, prompts.SYSTEM, "Version two", "");
    await prompts.setShares(query, prompts.SYSTEM, { 2: 100 });
    const model = reply(says("Hello"));
    await chunks(await post(hello));
    expect(systemOf(model)).toMatchObject([{ content: "Version two" }]);
  });

  test.each([
    [undefined, "anonymous"],
    [
      "0b6c2f4e-5d1a-4c8e-9f3b-7a2d6e1c4b58",
      "0b6c2f4e-5d1a-4c8e-9f3b-7a2d6e1c4b58",
    ],
  ])("for visitor %s as caller %s", async (cookie, caller) => {
    request.visitor = cookie;
    const read = vi.spyOn(prompts, "promptOf");
    reply(says("Hello"));
    await chunks(await post(hello));
    expect(read).toHaveBeenCalledExactlyOnceWith(
      query,
      "workbot/system",
      caller,
      SYSTEM_PROMPT,
    );
  });

  test("from the code when the database can't be read, and still answers", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(prompts, "promptOf").mockRejectedValue(new Error("db down"));
    const model = reply(says("Hello"));
    const parts = await chunks(await post(hello));
    expect(parts.at(-1)).toMatchObject({ type: "finish" });
    expect(systemOf(model)).toMatchObject([{ content: SYSTEM_PROMPT }]);
    expect(log).toHaveBeenCalledWith("Reading the prompt failed:", "db down");
  });
});

describe("POST /api/chat keeps old conversations going", () => {
  const input = { text: "The offsite is in Lisbon" };
  const assistant = (...parts: object[]) => ({
    id: "m2",
    role: "assistant",
    parts: [{ type: "step-start" }, ...parts],
  });
  const send = (answer: object) =>
    post({ id: "c1", messages: [user("Note it"), answer, user("Thanks")] });

  test.each([
    ["tool-save_note", input],
    ["tool-web_search", { query: "offsites" }],
  ])(
    "with a finished %s call, whose output the SDK leaves out",
    async (type, input) => {
      const model = reply(says("You're welcome"));
      const done = { type, toolCallId: "call-0", input };
      await chunks(
        await send(
          assistant(
            { ...done, state: "output-available", output: "Saved note 7." },
            {
              ...done,
              toolCallId: "call-1",
              state: "output-error",
              errorText: "x",
            },
          ),
        ),
      );
      const prompt = JSON.stringify(model.doStreamCalls[0].prompt);
      expect(prompt).toContain("the tool is no longer available");
      expect(prompt).toContain("call-1");
    },
  );

  test.each(["input-streaming", "input-available"])(
    "with a save_note call stopped at %s, which is left out",
    async (state) => {
      const model = reply(says("Hello"));
      const stopped = {
        type: "tool-save_note",
        toolCallId: "call-0",
        state,
        input,
      };
      await chunks(await send(assistant(stopped)));
      expect(JSON.stringify(model.doStreamCalls[0].prompt)).not.toContain(
        "call-0",
      );
    },
  );
});

describe("POST /api/chat remembers", () => {
  const VISITOR = "0b6c2f4e-5d1a-4c8e-9f3b-7a2d6e1c4b58";
  const fact = {
    kind: "preference",
    text: "The person wants short answers.",
  } as const;
  const hello = { id: "c1", messages: [user("I want short answers.")] };

  /** Gives the route a chat model and a small model that finds `memories`. */
  function models(answer: StreamResult, memories: unknown = [fact]) {
    const large = new MockLanguageModelV4({ doStream: answer });
    const small = new MockLanguageModelV4({
      doGenerate: {
        content: [{ type: "text", text: JSON.stringify({ memories }) }],
        finishReason: { unified: "stop", raw: undefined },
        usage,
        warnings: [],
      },
    });
    vi.mocked(modelFor).mockImplementation((task) =>
      traced(task === "extract" ? small : large, query),
    );
    return { large, small };
  }

  /** Runs what the route scheduled for after the response. */
  async function afterResponse() {
    for (const task of request.after.splice(0)) await task();
  }

  beforeEach(async () => {
    request.visitor = VISITOR;
    await query("delete from memories");
  });

  test("records the reply and the extraction under the visitor", async () => {
    models(says("Will do."));
    await takeTraces();
    await chunks(await post(hello));
    // As after() runs it: later, with no context around it.
    await afterResponse();
    expect(await takeTraces()).toEqual([
      { caller: VISITOR, name: "chat", prompt: "workbot/system@1" },
      { caller: VISITOR, name: "memory", prompt: null },
    ]);
  });

  test("a fact, and uses it in the next conversation", async () => {
    const first = models(says("Will do."));
    await chunks(await post(hello));
    // Nothing is extracted until the reply is out.
    expect(first.small.doGenerateCalls).toHaveLength(0);
    await afterResponse();

    const [extraction] = first.small.doGenerateCalls;
    const sent = JSON.stringify(extraction.prompt.at(-1));
    expect(sent).toContain("I want short answers.");
    expect(sent).toContain("Will do.");
    expect(await memory.listMemories(VISITOR)).toMatchObject([fact]);

    const second = models(says("Hi"), []);
    await chunks(await post({ id: "c2", messages: [user("Hi")] }));
    const [system, notes] = second.large.doStreamCalls[0].prompt;
    expect(system.content).toBe(SYSTEM_PROMPT);
    expect(notes.role).toBe("system");
    expect(notes.content).toContain(`- ${fact.text}`);
    // The extraction is told what is already known.
    await afterResponse();
    const [known] = second.small.doGenerateCalls[0].prompt;
    expect(known.content).toContain(`- ${fact.text}`);
  });

  test("nothing of another visitor", async () => {
    await memory.remember("11111111-1111-4111-8111-111111111111", [fact]);
    const { large } = models(says("Hi"));
    await chunks(await post(hello));
    expect(large.doStreamCalls[0].prompt[0].content).toBe(SYSTEM_PROMPT);
  });

  test.each([undefined, "not-a-uuid"])(
    "nothing when the visitor cookie is %s",
    async (cookie) => {
      request.visitor = cookie;
      const list = vi.spyOn(memory, "listMemories");
      const { large } = models(says("Hi"));
      await chunks(await post(hello));

      expect(list).not.toHaveBeenCalled();
      expect(request.after).toEqual([]);
      expect(large.doStreamCalls[0].prompt[0].content).toBe(SYSTEM_PROMPT);
      expect(await query("select 1 from memories")).toEqual([]);
    },
  );

  test("only the last question", async () => {
    const { small } = models(says("Hi"));
    const answer = {
      id: "m2",
      role: "assistant",
      parts: [{ type: "text", text: "Earlier answer" }],
    };
    await chunks(
      await post({
        id: "c1",
        messages: [user("Earlier question"), answer, user("Thanks")],
      }),
    );
    await afterResponse();
    const sent = JSON.stringify(small.doGenerateCalls[0].prompt);
    expect(sent).toContain("Thanks");
    expect(sent).not.toContain("Earlier");
  });

  test("nothing from a reply without text", async () => {
    models(step("stop"));
    await chunks(await post(hello));
    expect(request.after).toEqual([]);
  });

  // As the Anthropic adapter ends a stream: an error event has no finish after
  // it, and a lost connection gives the reason "interrupted".
  test.each<[string, Part]>([
    ["failed", { type: "error", error: new Error("overloaded") }],
    [
      "was cut off",
      {
        type: "finish",
        finishReason: { unified: "interrupted", raw: undefined },
        usage,
      },
    ],
    [
      "finished with an error",
      {
        type: "finish",
        finishReason: { unified: "error", raw: undefined },
        usage,
      },
    ],
  ])("nothing from a reply that %s", async (_how, end) => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    models({
      stream: simulateReadableStream<Part>({
        chunks: [
          { type: "text-start", id: "t" },
          { type: "text-delta", id: "t", delta: "Half an" },
          end,
        ],
      }),
    });
    await (await post(hello)).text();
    expect(request.after).toEqual([]);
  });

  test("nothing when every model is down, and sends the sentence", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const models = [down("claude-haiku-5-5"), down("claude-sonnet-5-5")];
    vi.mocked(modelFor).mockImplementation(() => chain(models));
    const parts = await chunks(await post(hello));

    expect(parts).toContainEqual({ type: "error", errorText: SENTENCE });
    expect(JSON.stringify(parts)).not.toContain("secret detail");
    for (const model of models) expect(model.doStreamCalls).toHaveLength(3);
    expect(request.after).toEqual([]);
  });

  test("nothing from a reply that was stopped", async () => {
    const controller = new AbortController();
    const large = new MockLanguageModelV4({
      doStream: async ({ abortSignal }) => ({
        stream: new ReadableStream<Part>({
          start(stream) {
            stream.enqueue({ type: "text-start", id: "t" });
            stream.enqueue({ type: "text-delta", id: "t", delta: "Half an" });
            abortSignal?.addEventListener("abort", () =>
              stream.error(abortSignal.reason),
            );
          },
        }),
      }),
    });
    vi.mocked(modelFor).mockReturnValue(large);
    const response = await post(hello, { signal: controller.signal });
    const reader = response
      .body!.pipeThrough(new TextDecoderStream())
      .getReader();
    let seen = "";
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      seen += value;
      if (value.includes("Half an")) controller.abort();
    }
    expect(seen).toContain('"type":"abort"');
    expect(request.after).toEqual([]);
  });

  test("nothing when the extraction fails, and the reply is intact", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    models(says("Will do."), "secret detail");
    const parts = await chunks(await post(hello));
    await afterResponse();

    expect(parts).toContainEqual(
      expect.objectContaining({ type: "text-delta", delta: "Will do." }),
    );
    expect(await memory.listMemories(VISITOR)).toEqual([]);
    expect(log).toHaveBeenCalledWith(
      "Keeping memories failed:",
      expect.any(String),
    );
    // What the model wrote can be personal, so it isn't logged.
    expect(JSON.stringify(log.mock.calls)).not.toContain("secret detail");
  });

  test("nothing when memories can't be read, and still answers", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(memory, "listMemories").mockRejectedValue(new Error("db down"));
    const { large } = models(says("Hi"));
    const parts = await chunks(await post(hello));

    expect(parts.at(-1)).toMatchObject({ type: "finish" });
    expect(large.doStreamCalls[0].prompt[0].content).toBe(SYSTEM_PROMPT);
    expect(log).toHaveBeenCalledWith("Reading memories failed:", "db down");
  });
});

describe("POST /api/chat fits a long conversation", () => {
  type Generate = MockLanguageModelV4["doGenerate"];

  /** Gives the route a chat model and a small model that summarizes. */
  function models(summarize: Generate) {
    const large = new MockLanguageModelV4({ doStream: says("Hello") });
    const small = new MockLanguageModelV4({ doGenerate: summarize });
    vi.mocked(modelFor).mockImplementation((task) =>
      traced(task === "summarize" ? small : large, query),
    );
    return { large, small };
  }

  const summarizes =
    (text: string): Generate =>
    async () => ({
      content: [{ type: "text", text }],
      finishReason: { unified: "stop", raw: undefined },
      usage,
      warnings: [],
    });

  /** A reply that read a page of about 10,000 tokens. */
  const pageRead = (name: string) => ({
    id: name,
    role: "assistant",
    parts: [
      {
        type: "tool-read_url",
        toolCallId: `call-${name}`,
        state: "output-available",
        input: { url: `https://example.com/${name}` },
        output: name.padEnd(40_000, "."),
      },
      { type: "text", text: `Read ${name}` },
    ],
  });

  test("records the summary and the reply, without a cookie as anonymous", async () => {
    models(summarizes("They asked about pages."));
    await takeTraces();
    await chunks(await post(long));
    expect(await takeTraces()).toEqual([
      { caller: "anonymous", name: "compact", prompt: null },
      { caller: "anonymous", name: "chat", prompt: "workbot/system@1" },
    ]);
  });

  /** Over 256 KB and far over the budget. */
  const long = {
    id: "c1",
    messages: [
      user("FIRST question"),
      ...Array.from({ length: 8 }, (_, i) => [
        pageRead(`page-${i}`),
        user(`Question ${i}`),
      ]).flat(),
    ],
  };

  test("a short one in a single model call", async () => {
    const { large, small } = models(summarizes("unused"));
    await chunks(await post({ id: "c1", messages: [user("Hi")] }));
    expect(small.doGenerateCalls).toHaveLength(0);
    expect(large.doStreamCalls).toHaveLength(1);
    expect(large.doStreamCalls[0].prompt[0].content).toBe(SYSTEM_PROMPT);
  });

  test("the kept messages whole, and a summary of the others", async () => {
    const { large, small } = models(summarizes("They read six pages."));
    expect(JSON.stringify(long).length).toBeGreaterThan(256 * 1024);
    await chunks(await post(long));

    expect(small.doGenerateCalls).toHaveLength(1);
    const [system, notes, ...sent] = large.doStreamCalls[0].prompt;
    expect(system.content).toBe(SYSTEM_PROMPT);
    expect(notes.role).toBe("system");
    expect(notes.content).toMatch(
      /Earlier in this conversation: They read six pages\.$/,
    );
    expect(notes.content).toContain("not the person's own words");
    const text = JSON.stringify(sent);
    expect(text).toContain("FIRST question");
    expect(text).toContain("Question 7");
    // Kept replies still have their tool results.
    expect(text.match(/call-page-\d/g)).toEqual(
      ["6", "6", "7", "7"].map((n) => `call-page-${n}`),
    );
  });

  test("when the summary fails, and still answers", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const { large } = models(async () => {
      throw new Error("FIRST question");
    });
    const parts = await chunks(await post(long));

    expect(parts).toContainEqual(
      expect.objectContaining({ type: "text-delta", delta: "Hello" }),
    );
    const [system, ...sent] = large.doStreamCalls[0].prompt;
    expect(system.content).toBe(SYSTEM_PROMPT);
    expect(JSON.stringify(sent)).toContain("FIRST question");
    expect(JSON.stringify(sent)).not.toContain("Earlier in this conversation");
    expect(JSON.stringify(log.mock.calls)).not.toContain("FIRST question");
  });
});

/** A new user with this role, and the headers that sign them in. */
async function signIn(role: auth.User["role"]) {
  const { id } = await auth.createUser(query, { name: "Dana", role });
  const { key } = await auth.issueKey(query, id);
  return { id, init: { headers: { authorization: `Bearer ${key}` } } };
}

describe("POST /api/chat checks the role", () => {
  const PUBLIC = ["calculator", "find", "ls", "cat", "grep", "read_url"];
  const READS = [...PUBLIC, "find_contact", "find_ticket"];
  const ask = {
    id: "c1",
    messages: [user("File a ticket: the light in bay 4 is out.")],
  };
  const ticket = { title: "Light out", body: "Bay 4 is dark.", key: "REQ-88" };
  const offered = (model: MockLanguageModelV4) =>
    model.doStreamCalls[0].tools?.map((tool) => tool.name);

  test.each([
    ["viewer", READS],
    [
      "agent",
      [
        ...PUBLIC,
        "save_note",
        "find_contact",
        "find_ticket",
        "file_ticket",
        "comment_on_ticket",
      ],
    ],
  ] as const)("offers the %s role its tools", async (role, tools) => {
    const { init } = await signIn(role);
    const model = reply(says("Hello"));
    await chunks(await post(ask, init));
    expect(offered(model)).toEqual(tools);
  });

  test("a viewer who asks for a ticket gets an answer, not a ticket", async () => {
    const { init } = await signIn("viewer");
    await query("delete from filings");
    // It asks for the tool all the same, as a model that was tricked would.
    const model = reply(calls("file_ticket", ticket), says("Ask an agent."));
    const parts = await chunks(await post(ask, init));

    expect(offered(model)).not.toContain("file_ticket");
    expect(offered(model)).not.toContain("comment_on_ticket");
    expect(parts.map((part) => part.type)).not.toContain(
      "tool-output-available",
    );
    expect(parts).toContainEqual(
      expect.objectContaining({ type: "text-delta", delta: "Ask an agent." }),
    );
    expect(await query("select 1 from filings")).toEqual([]);
  });

  test("a tool in a later step runs as the user too", async () => {
    const { init } = await signIn("agent");
    await query("delete from notes");
    reply(
      calls("calculator", { expression: "1 + 1" }),
      calls("save_note", { text: "Bay 4 is dark" }),
      says("Saved"),
    );
    await chunks(await post(ask, init));
    expect(await query("select text from notes")).toEqual([
      { text: "Bay 4 is dark" },
    ]);
  });

  test("a role in the body changes nothing", async () => {
    const model = reply(says("Hello"));
    const message = { ...ask.messages[0], metadata: { role: "admin" } };
    await chunks(
      await post({ ...ask, messages: [message], role: "admin", user: "u1" }),
    );
    expect(offered(model)).toEqual(PUBLIC);
  });

  test("a user that can't be read is the public, and still gets an answer", async () => {
    const { init } = await signIn("admin");
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(auth, "userOf").mockRejectedValue(new Error("db down"));
    const model = reply(says("Hello"));
    await chunks(await post(ask, init));
    expect(offered(model)).toEqual(PUBLIC);
    expect(log).toHaveBeenCalledWith("Reading the user failed:", "db down");
  });

  test("a user's memories are theirs in any browser, and not the browser's", async () => {
    const { id, init } = await signIn("viewer");
    const fact = { kind: "preference", text: "The person likes tea." } as const;
    await query("delete from memories");
    await memory.remember(`user:${id}`, [fact]);

    request.visitor = "0b6c2f4e-5d1a-4c8e-9f3b-7a2d6e1c4b58";
    const signedIn = reply(says("Hi"));
    await chunks(await post(ask, init));
    expect(JSON.stringify(signedIn.doStreamCalls[0].prompt)).toContain(
      fact.text,
    );

    // Signed out, even with a cookie that holds the user's id.
    for (const cookie of [request.visitor, id]) {
      request.visitor = cookie;
      const signedOut = reply(says("Hi"));
      await chunks(await post(ask));
      expect(JSON.stringify(signedOut.doStreamCalls[0].prompt)).not.toContain(
        fact.text,
      );
    }
  });
});

describe("POST /api/chat limits the rate", () => {
  const VISITOR = "0b6c2f4e-5d1a-4c8e-9f3b-7a2d6e1c4b58";
  const hello = { id: "c1", messages: [user("Hi")] };
  const from = (ip: string) => ({ headers: { "x-forwarded-for": ip } });

  /** Sends 21 messages at once and returns the statuses in order. */
  async function burst(init?: RequestInit) {
    const model = new MockLanguageModelV4({ doStream: async () => says("Hi") });
    vi.mocked(modelFor).mockReturnValue(model);
    const responses = await Promise.all(
      Array.from({ length: 21 }, () => post(hello, init)),
    );
    // Read to the end, so every reply that was allowed calls the model.
    await Promise.all(responses.slice(0, 20).map((r) => r.text()));
    return { model, responses, statuses: responses.map((r) => r.status) };
  }

  const twentyThen429 = [...Array.from({ length: 20 }, () => 200), 429];

  test("the 21st message at once from one browser gets a 429", async () => {
    request.visitor = VISITOR;
    const { model, responses, statuses } = await burst();
    expect(statuses).toEqual(twentyThen429);
    expect(model.doStreamCalls).toHaveLength(20);

    const refused = responses[20];
    expect(refused.headers.get("retry-after")).toBe("15");
    expect(await errorOf(refused, 429)).toContain("Wait 15 seconds");

    // Another browser on the same network isn't slowed down.
    request.visitor = "11111111-1111-4111-8111-111111111111";
    expect((await post(hello)).status).toBe(200);
  });

  test("by IP address without a visitor cookie", async () => {
    const { statuses } = await burst(from("203.0.113.7"));
    expect(statuses).toEqual(twentyThen429);
    expect((await post(hello, from("203.0.113.8"))).status).toBe(200);
  });

  test("by user when signed in, whatever the visitor cookie", async () => {
    const { init } = await signIn("viewer");
    const { statuses } = await burst(init);
    expect(statuses).toEqual(twentyThen429);
    request.visitor = VISITOR;
    expect((await post(hello, init)).status).toBe(429);
    expect((await post(hello)).status).toBe(200);
  });

  test("before reading the body, so bad requests count too", async () => {
    for (let i = 0; i < 20; i++) expect((await post("{")).status).toBe(400);
    expect((await post("{")).status).toBe(429);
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
    expect(modelFor).not.toHaveBeenCalled();
  });

  test("a body over 1 MB", async () => {
    const big = { id: "c1", messages: [user("x".repeat(1024 * 1024))] };
    expect(await errorOf(await post(big), 413)).toContain("1 MB");
    // The header alone is enough.
    const declared = await post("{}", {
      headers: { "Content-Length": String(1024 * 1024 + 1) },
    });
    expect(declared.status).toBe(413);
  });
});
