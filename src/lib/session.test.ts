import { describe, expect, test } from "vitest";
import type { Completion, Provider, Usage } from "./providers";
import { Session } from "./session";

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
      { id: `${name}-small`, inputPrice: 1, outputPrice: 5 },
      { id: `${name}-large`, inputPrice: 3, outputPrice: 15 },
    ],
    async stream(completion, onText) {
      requests.push(structuredClone(completion));
      if (reply instanceof Error) throw reply;
      for (const chunk of reply) onText(chunk);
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
    expect(await session.send("Hi", (t) => chunks.push(t))).toBe("Hello");
    expect(chunks).toEqual(["Hel", "lo"]);

    await session.send("Again", () => {});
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
    await session.send("Hi", () => {});

    const failing = fakeProvider("anthropic", new Error("overloaded"));
    session.use(failing.provider);
    await expect(session.send("Again", () => {})).rejects.toThrow("overloaded");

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
    await session.send("First", () => {});

    session.use(openai.provider, "openai-large");
    await session.send("Second", () => {});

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
    await session.send("Hi", () => {}); // small: 2 * $1 + 1 * $5 = $7
    session.use(provider, "anthropic-large");
    await session.send("Hi", () => {}); // large: 2 * $3 + 1 * $15 = $21

    expect(session.cost()).toEqual({
      inputTokens: 4_000_000,
      outputTokens: 2_000_000,
      dollars: 28,
      unpriced: [],
    });
  });

  test("cost() counts an unlisted model's tokens and names it unpriced", async () => {
    const { provider } = fakeProvider("anthropic", ["ok"], {
      inputTokens: 1_000_000,
      outputTokens: 1_000_000,
    });
    const session = new Session({ ...base, provider });
    await session.send("Hi", () => {}); // $1 + $5 = $6
    session.use(provider, "anthropic-unlisted");
    await session.send("Hi", () => {});
    await session.send("Hi", () => {});

    expect(session.cost()).toEqual({
      inputTokens: 3_000_000,
      outputTokens: 3_000_000,
      dollars: 6,
      unpriced: ["anthropic/anthropic-unlisted"],
    });
  });
});
