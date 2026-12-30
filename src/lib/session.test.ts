import { beforeEach, describe, expect, test, vi } from "vitest";
import { z } from "zod";

import { query } from "./db";
import type { Completion, Provider, ToolCall, Usage } from "./providers";
import { Session } from "./session";
import { tool } from "./tool";

/** A provider that replies with canned chunks and records each request. */
function fakeProvider(
  name: Provider["name"],
  reply: string[] | Error,
  usage: Usage = { inputTokens: 1_000, outputTokens: 500 },
) {
  const requests: Completion[] = [];
  const provider: Provider = {
    name,
    models: [
      { id: `${name}-small`, inputPrice: 1, outputPrice: 5, cacheRead: 0.1 },
      { id: `${name}-large`, inputPrice: 3, outputPrice: 15, cacheRead: 0.1 },
    ],
    async stream(completion, events) {
      requests.push(structuredClone(completion));
      if (reply instanceof Error) throw reply;
      for (const chunk of reply) events.text(chunk);
      return usage;
    },
  };
  return { provider, requests };
}

const base = { system: "Be brief.", maxTokens: 256 };

describe("Session", () => {
  test("defaults to the provider's first model", () => {
    const { provider } = fakeProvider("anthropic", ["ok"]);
    expect(new Session({ ...base, provider }).model).toBe("anthropic-small");
  });

  test("streams the reply and keeps the whole conversation", async () => {
    const { provider, requests } = fakeProvider("anthropic", ["Hel", "lo"]);
    const session = new Session({
      ...base,
      provider,
      temperature: 0.2,
      effort: "low",
    });

    const chunks: string[] = [];
    expect(await session.send("Hi", { text: (t) => chunks.push(t) })).toBe(
      "Hello",
    );
    expect(chunks).toEqual(["Hel", "lo"]);

    await session.send("Again", { text: () => {} });
    expect(requests[1]).toEqual({
      model: "anthropic-small",
      system: "Be brief.",
      maxTokens: 256,
      temperature: 0.2,
      effort: "low",
      messages: [
        { role: "user", content: "Hi" },
        { role: "assistant", content: "Hello" },
        { role: "user", content: "Again" },
      ],
    });
    expect(session.history).toHaveLength(4);
  });

  test("a failed turn leaves nothing in the history or the cost", async () => {
    const { provider } = fakeProvider("anthropic", ["ok"]);
    const session = new Session({ ...base, provider });
    await session.send("Hi", { text: () => {} });

    const failing = fakeProvider("anthropic", new Error("overloaded"));
    session.use(failing.provider);
    await expect(session.send("Again", { text: () => {} })).rejects.toThrow(
      "overloaded",
    );

    expect(session.history).toEqual([
      { role: "user", content: "Hi" },
      { role: "assistant", content: "ok" },
    ]);
    expect(session.turns).toHaveLength(1);
  });

  test("use() switches model and provider and keeps the history", async () => {
    const anthropic = fakeProvider("anthropic", ["one"]);
    const openai = fakeProvider("openai", ["two"]);
    const session = new Session({ ...base, provider: anthropic.provider });
    await session.send("First", { text: () => {} });

    session.use(openai.provider, "openai-large");
    await session.send("Second", { text: () => {} });

    expect(openai.requests[0].model).toBe("openai-large");
    expect(openai.requests[0].messages).toEqual([
      { role: "user", content: "First" },
      { role: "assistant", content: "one" },
      { role: "user", content: "Second" },
    ]);
    expect(session.turns.map((t) => `${t.provider}/${t.model}`)).toEqual([
      "anthropic/anthropic-small",
      "openai/openai-large",
    ]);
  });

  test("cost() prices each turn by the model that answered it", async () => {
    const { provider } = fakeProvider("anthropic", ["ok"], {
      inputTokens: 2_000_000,
      outputTokens: 1_000_000,
    });
    const session = new Session({ ...base, provider });
    await session.send("Hi", { text: () => {} }); // small: 2 * $1 + 1 * $5 = $7
    session.use(provider, "anthropic-large");
    await session.send("Hi", { text: () => {} }); // large: 2 * $3 + 1 * $15 = $21

    expect(session.cost()).toEqual({
      inputTokens: 4_000_000,
      outputTokens: 2_000_000,
      dollars: 28,
      unpriced: [],
    });
  });

  test("cost() prices cached and written tokens apart", async () => {
    const { provider } = fakeProvider("anthropic", ["ok"], {
      inputTokens: 3_000_000,
      outputTokens: 0,
      cachedTokens: 1_000_000,
      cacheWriteTokens: 1_000_000,
    });
    const session = new Session({ ...base, provider });
    await session.send("Hi", { text: () => {} });

    // $1 a million: one at full price, one at 0.1, one at 1.25.
    expect(session.cost().dollars).toBeCloseTo(2.35);
    expect(session.cost().inputTokens).toBe(3_000_000);
  });

  test("cost() counts an unlisted model's tokens and names it unpriced", async () => {
    const { provider } = fakeProvider("anthropic", ["ok"], {
      inputTokens: 1_000_000,
      outputTokens: 1_000_000,
    });
    const session = new Session({ ...base, provider });
    await session.send("Hi", { text: () => {} }); // $1 + $5 = $6
    session.use(provider, "anthropic-unlisted");
    await session.send("Hi", { text: () => {} });
    await session.send("Hi", { text: () => {} });

    expect(session.cost()).toEqual({
      inputTokens: 3_000_000,
      outputTokens: 3_000_000,
      dollars: 6,
      unpriced: ["anthropic/anthropic-unlisted"],
    });
  });

  test("passes its tools, forwards calls and keeps only text in the history", async () => {
    const echo = tool({
      name: "echo",
      access: "public",
      description: "Echoes text.",
      input: z.object({ text: z.string() }),
      async run({ text }) {
        return text;
      },
    });
    const requests: Completion[] = [];
    const call: ToolCall = {
      name: "echo",
      input: { text: "hi" },
      result: "hi",
      failed: false,
    };
    const provider: Provider = {
      name: "anthropic",
      models: [{ id: "m", inputPrice: 1, outputPrice: 1, cacheRead: 0.1 }],
      async stream(completion, events) {
        requests.push(completion);
        events.text("Echoing. ");
        events.tool?.(call);
        events.text("It said hi.");
        return { inputTokens: 1, outputTokens: 1 };
      },
    };
    const session = new Session({ ...base, provider, tools: [echo] });
    const calls: ToolCall[] = [];
    const reply = await session.send("Echo hi", {
      text: () => {},
      tool: (c) => calls.push(c),
    });

    expect(requests[0].tools).toEqual([echo]);
    expect(calls).toEqual([call]);
    expect(reply).toBe("Echoing. It said hi.");
    expect(session.history).toEqual([
      { role: "user", content: "Echo hi" },
      { role: "assistant", content: "Echoing. It said hi." },
    ]);
  });

  test("record() counts a call in cost() and leaves the history alone", async () => {
    const { provider } = fakeProvider("anthropic", ["ok"]);
    const session = new Session({ ...base, provider });
    session.record("anthropic-large", {
      inputTokens: 1_000_000,
      outputTokens: 1_000_000,
    }); // $3 + $15
    session.record("anthropic-unlisted", { inputTokens: 5, outputTokens: 5 });

    expect(session.history).toEqual([]);
    expect(session.cost()).toEqual({
      inputTokens: 1_000_005,
      outputTokens: 1_000_005,
      dollars: 18,
      unpriced: ["anthropic/anthropic-unlisted"],
    });
  });
});

describe("traces", () => {
  const rows = () =>
    query(
      `select caller, name, prompt, model, input, output, cached, dollars, ms,
         ok, error
       from traces order by id`,
    );
  const row = {
    caller: "terminal",
    name: "chat",
    prompt: null,
    model: "anthropic-small",
    input: 1_000_000,
    output: 0,
    cached: 400_000,
    // $1 a million: 0.6 in full and 0.4 at a tenth.
    dollars: expect.closeTo(0.64),
    ms: expect.any(Number),
    ok: true,
    error: null,
  };
  const usage = {
    inputTokens: 1_000_000,
    outputTokens: 0,
    cachedTokens: 400_000,
  };

  beforeEach(async () => {
    await query("delete from traces");
  });

  test("a turn is stored with its time, and a recorded call without one", async () => {
    const { provider } = fakeProvider("anthropic", ["ok"], usage);
    const session = new Session({ ...base, provider, db: query });
    await session.send("Hi", { text: () => {} });
    session.record("anthropic-small", usage);
    await session.traced();

    expect(await rows()).toEqual([row, { ...row, ms: null }]);
  });

  test("a failed turn is stored without its message", async () => {
    const error = Object.assign(new Error("the prompt"), { status: 529 });
    const { provider } = fakeProvider("anthropic", error);
    const session = new Session({ ...base, provider, db: query });
    await expect(session.send("Hi", { text: () => {} })).rejects.toThrow(error);
    await session.traced();

    expect(await rows()).toEqual([
      {
        ...row,
        input: 0,
        cached: 0,
        dollars: 0,
        ok: false,
        error: "Error 529",
      },
    ]);
    expect(session.turns).toEqual([]);
  });

  test("an unreachable database doesn't break the chat", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const { provider } = fakeProvider("anthropic", ["ok"]);
    const db = async () => {
      throw new Error("no database");
    };
    const session = new Session({ ...base, provider, db });

    expect(await session.send("Hi", { text: () => {} })).toBe("ok");
    await session.traced();
    expect(log).toHaveBeenCalledOnce();
    log.mockRestore();
  });
});
