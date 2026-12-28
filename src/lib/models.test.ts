import { generateText } from "ai";
import { afterEach, expect, test, vi } from "vitest";

/** Loads models.ts afresh, so it reads a config with this ROUTES. */
async function loadModels(routes: string) {
  vi.resetModules();
  vi.stubEnv("ANTHROPIC_API_KEY", "test");
  vi.stubEnv("ROUTES", routes);
  return import("./models");
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

test("each task gets the model of its first route", async () => {
  const { modelFor } = await loadModels("");
  expect(modelFor("chat").modelId).toBe("claude-haiku-5-5");
  expect(modelFor("generate").modelId).toBe("claude-sonnet-5-5");
});

test("ROUTES changes a task's model", async () => {
  const { modelFor } = await loadModels("chat=openai/small");
  expect(modelFor("chat").modelId).toBe("gpt-5.4-nano");
});

test("a wrong ROUTES fails, naming the tasks and routes", async () => {
  const load = loadModels("chat=anthropic/medium");
  await expect(load).rejects.toThrow(
    /"chat=anthropic\/medium".*Tasks: chat, generate.*Routes: anthropic\/small/,
  );
});

test("calls are recorded", async () => {
  const { modelFor } = await loadModels("");
  // The database models.ts loaded, not one from before the reset.
  const { query } = await import("./db");
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response("{}", { status: 401 })),
  );

  await expect(
    generateText({ model: modelFor("chat"), prompt: "Hi" }),
  ).rejects.toThrow();
  expect(await query("select model, ok, error from traces")).toEqual([
    { model: "claude-haiku-5-5", ok: false, error: "AI_APICallError 401" },
  ]);
});

test("OUTAGE fails the model it names", async () => {
  vi.stubEnv("OUTAGE", "anthropic");
  const { modelFor } = await loadModels("");
  await expect(
    generateText({ model: modelFor("chat"), prompt: "Hi", maxRetries: 0 }),
  ).rejects.toThrow("Simulated outage of anthropic");
});
