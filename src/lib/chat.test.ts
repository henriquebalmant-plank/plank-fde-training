import { generateText } from "ai";
import { afterEach, describe, expect, test, vi } from "vitest";

/** Loads chat.ts afresh, so it reads a config with this environment. */
async function loadChat(env: Record<string, string> = {}) {
  vi.resetModules();
  vi.stubEnv("CHAT_PROVIDER", "");
  vi.stubEnv("CHAT_MODEL", "");
  for (const [name, value] of Object.entries(env)) vi.stubEnv(name, value);
  return import("./chat");
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("chatModel", () => {
  test.each([
    [{}, "anthropic", "claude-haiku-5-5"],
    [{ CHAT_MODEL: "some-model" }, "anthropic", "some-model"],
    [{ CHAT_PROVIDER: "openai" }, "openai", "gpt-5.4-mini"],
  ])("with %o is %s/%s", async (env, provider, modelId) => {
    const { chatModel } = await loadChat(env);
    expect(chatModel()).toMatchObject({
      provider: expect.stringContaining(provider),
      modelId,
    });
  });

  test.each([
    [{}, "anthropic", "claude-haiku-5-5"],
    [{ CHAT_MODEL: "claude-opus-5-5" }, "anthropic", "claude-haiku-5-5"],
    [{ CHAT_PROVIDER: "openai" }, "openai", "gpt-5.4-nano"],
  ])("small with %o is %s/%s", async (env, provider, modelId) => {
    const { chatModel } = await loadChat(env);
    expect(chatModel("small")).toMatchObject({
      provider: expect.stringContaining(provider),
      modelId,
    });
  });
});

test("chatModel records its calls", async () => {
  const { chatModel } = await loadChat({ ANTHROPIC_API_KEY: "test" });
  // The database chat.ts loaded, not one from before the reset.
  const { query } = await import("./db");
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response("{}", { status: 401 })),
  );

  await expect(
    generateText({ model: chatModel(), prompt: "Hi" }),
  ).rejects.toThrow();
  expect(await query("select model, ok, error from traces")).toEqual([
    { model: "claude-haiku-5-5", ok: false, error: "AI_APICallError 401" },
  ]);
});
