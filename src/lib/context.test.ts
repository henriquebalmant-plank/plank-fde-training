import { APICallError, type UIMessage } from "ai";
import { MockLanguageModelV4 } from "ai/test";
import { afterEach, describe, expect, test, vi } from "vitest";

import {
  compact,
  fitContext,
  sizeOf,
  summarize,
  SUMMARY_INPUT_BUDGET,
  SUMMARY_RESULT_CHARS,
} from "./context";

type Role = "user" | "assistant";

function message(id: string, role: Role, text: string): UIMessage {
  return { id, role, parts: [{ type: "text", text }] };
}

/** An assistant message that read a page. */
function pageRead(id: string, output: unknown): UIMessage {
  return {
    id,
    role: "assistant",
    parts: [
      {
        type: "tool-read_url",
        toolCallId: `call-${id}`,
        state: "output-available",
        input: { url: "https://example.com/pricing" },
        output,
      },
      { type: "text", text: `Read for ${id}` },
    ],
  };
}

/** m0 to m(count-1), alternating user and assistant, all the same size. */
function conversation(count: number): UIMessage[] {
  return Array.from({ length: count }, (_, i) =>
    message(`m${i}`, i % 2 ? "assistant" : "user", `text-${i} `.repeat(20)),
  );
}

const ids = (messages: UIMessage[]) => messages.map(({ id }) => id);

function writes(text: string) {
  return new MockLanguageModelV4({
    doGenerate: {
      content: [{ type: "text", text }],
      finishReason: { unified: "stop", raw: undefined },
      usage: {
        inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 },
        outputTokens: { total: 1, text: 1, reasoning: 0 },
      },
      warnings: [],
    },
  });
}

/** The user prompt of the model's only call. */
function promptOf(model: MockLanguageModelV4): string {
  expect(model.doGenerateCalls).toHaveLength(1);
  const last = model.doGenerateCalls[0].prompt.at(-1);
  const part = last?.role === "user" ? last.content[0] : undefined;
  if (part?.type !== "text") throw new Error("No text prompt");
  return part.text;
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("sizeOf", () => {
  test("is about a token per 4 characters of text", () => {
    const size = sizeOf(message("a", "user", "x".repeat(4000)));
    expect(size).toBeGreaterThanOrEqual(1000);
    expect(size).toBeLessThan(1020);
  });

  test("counts tool inputs, results and errors", () => {
    const small = sizeOf(pageRead("a", "short"));
    expect(sizeOf(pageRead("a", "x".repeat(8000)))).toBeGreaterThan(
      small + 1900,
    );
    expect(sizeOf(pageRead("a", { rows: ["x".repeat(8000)] }))).toBeGreaterThan(
      small + 1900,
    );
    const failed: UIMessage = {
      id: "a",
      role: "assistant",
      parts: [
        {
          type: "tool-save_note",
          toolCallId: "1",
          state: "output-error",
          input: { text: "x".repeat(4000) },
          errorText: "y".repeat(4000),
        },
      ],
    };
    expect(sizeOf(failed)).toBeGreaterThan(2000);
  });
});

describe("fitContext", () => {
  test("returns a conversation within budget untouched", () => {
    const messages = conversation(6);
    const total = messages.reduce((sum, m) => sum + sizeOf(m), 0);
    const { kept, dropped } = fitContext(messages, total);
    expect(kept).toBe(messages);
    expect(dropped).toEqual([]);
  });

  test("over budget, keeps the first and as many of the latest as fit", () => {
    const messages = conversation(9);
    const budget = sizeOf(messages[0]) * 4;
    const { kept, dropped } = fitContext(messages, budget);
    expect(ids(kept)).toEqual(["m0", "m6", "m7", "m8"]);
    expect(ids(dropped)).toEqual(["m1", "m2", "m3", "m4", "m5"]);
  });

  test("keeps the first and the latest even when they are over budget", () => {
    const messages = conversation(5);
    messages[4] = message("m4", "user", "x".repeat(10_000));
    const { kept, dropped } = fitContext(messages, 100);
    expect(ids(kept)).toEqual(["m0", "m4"]);
    expect(ids(dropped)).toEqual(["m1", "m2", "m3"]);
  });

  test("keeps a lone message over budget once", () => {
    const messages = conversation(1);
    expect(fitContext(messages, 1)).toEqual({ kept: messages, dropped: [] });
    expect(fitContext([], 1)).toEqual({ kept: [], dropped: [] });
  });

  test("a large tool result pushes its message and the older ones out", () => {
    const messages = conversation(7);
    const budget = 1000;
    expect(fitContext(messages, budget).dropped).toEqual([]);
    messages[3] = pageRead("m3", "x".repeat(8000));
    const { kept, dropped } = fitContext(messages, budget);
    // m2 would fit, but keeping it would leave a hole in the recent messages.
    expect(ids(kept)).toEqual(["m0", "m4", "m5", "m6"]);
    expect(ids(dropped)).toEqual(["m1", "m2", "m3"]);
  });
});

describe("summarize", () => {
  test("sends the text and tool calls, and returns the trimmed summary", async () => {
    const model = writes("  They compared prices.\n");
    const summary = await summarize(model, [
      message("a", "user", "Compare the plans"),
      pageRead("b", "Pro costs $20"),
    ]);

    expect(summary).toBe("They compared prices.");
    const prompt = promptOf(model);
    expect(prompt).toContain("User: Compare the plans");
    expect(prompt).toContain(
      'WorkBot: [called read_url with {"url":"https://example.com/pricing"}]\nResult: Pro costs $20\nRead for b',
    );
    expect(prompt).not.toContain("omitted");
    const [call] = model.doGenerateCalls;
    expect(call.maxOutputTokens).toBe(512);
    expect(call.prompt[0]).toMatchObject({
      role: "system",
      content: expect.stringContaining("under 150 words"),
    });
  });

  test("cuts each tool result to 500 characters", async () => {
    const model = writes("ok");
    await summarize(model, [
      pageRead("a", "#".repeat(5000)),
      pageRead("b", { page: "#".repeat(5000) }),
    ]);
    const runs = promptOf(model)
      .match(/#+/g)
      ?.map((run) => run.length);
    expect(runs).toEqual([
      SUMMARY_RESULT_CHARS,
      SUMMARY_RESULT_CHARS - '{"page":"'.length,
    ]);
  });

  test("caps the input, keeping the newest part and saying so", async () => {
    const model = writes("ok");
    const limit = SUMMARY_INPUT_BUDGET * 4;
    await summarize(model, [
      message("a", "user", "OLDEST"),
      message("b", "assistant", "x".repeat(limit)),
      message("c", "user", "NEWEST"),
    ]);
    const prompt = promptOf(model);
    const body = prompt.slice(
      "<conversation>\n".length,
      prompt.indexOf("\n</conversation>"),
    );
    expect(body.length).toBe(limit);
    expect(body).toMatch(/^\[The earliest part was omitted\.\]/);
    expect(body).toMatch(/User: NEWEST$/);
    expect(body).not.toContain("OLDEST");
  });

  // Both offsets, so one of the two lands in the middle of an emoji.
  test.each(["", "x"])("never cuts an emoji in half (%j)", async (pad) => {
    const result = writes("ok");
    await summarize(result, [pageRead("a", pad + "😀".repeat(400))]);
    expect(promptOf(result).isWellFormed()).toBe(true);

    const long = writes("ok");
    const text = "😀".repeat(SUMMARY_INPUT_BUDGET * 2) + pad;
    await summarize(long, [message("a", "user", text)]);
    expect(promptOf(long).isWellFormed()).toBe(true);
  });

  test("throws on an empty summary", async () => {
    await expect(summarize(writes(" "), conversation(1))).rejects.toThrow(
      "empty summary",
    );
  });
});

describe("compact", () => {
  test("makes no model call within the default budget", async () => {
    const model = writes("unused");
    const messages = conversation(4);
    expect(await compact(model, messages)).toEqual({ messages });
    expect(model.doGenerateCalls).toHaveLength(0);
  });

  test("summarizes only the dropped messages", async () => {
    const model = writes("The middle.");
    const messages = conversation(6);
    const result = await compact(model, messages, sizeOf(messages[0]) * 3);

    expect(ids(result.messages)).toEqual(["m0", "m4", "m5"]);
    expect(result.summary).toBe("The middle.");
    const sent = new Set(promptOf(model).match(/text-\d/g));
    expect([...sent]).toEqual(["text-1", "text-2", "text-3"]);
  });

  test("keeps the messages when the summary fails, logging no text", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const model = new MockLanguageModelV4({
      doGenerate: async () => {
        throw new APICallError({
          message: "refused: text-1",
          url: "https://api.example.com",
          requestBodyValues: { prompt: "text-1" },
          statusCode: 400,
        });
      },
    });
    const messages = conversation(6);
    const result = await compact(model, messages, 1);

    expect(ids(result.messages)).toEqual(["m0", "m5"]);
    expect(result.summary).toBeUndefined();
    expect(log.mock.calls).toEqual([
      ["Conversation summary failed:", "AI_APICallError (status 400)"],
    ]);
  });
});
