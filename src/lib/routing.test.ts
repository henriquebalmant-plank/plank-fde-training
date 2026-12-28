import { generateText } from "ai";
import { afterEach, describe, expect, test, vi } from "vitest";

import { priceOf } from "./providers";
import {
  allRoutes,
  modelFor,
  modelOf,
  parseRoutes,
  routes,
  routesFor,
  TASKS,
} from "./routing";

const keys = { anthropic: "test", openai: "test" };

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("modelOf", () => {
  test.each([
    ["anthropic/small", "claude-haiku-5-5"],
    ["anthropic/large", "claude-sonnet-5-5"],
    ["openai/small", "gpt-5.4-nano"],
    ["openai/large", "gpt-5.4"],
  ] as const)("%s is %s", (route, modelId) => {
    const model = modelOf(route, { keys });
    expect(model.modelId).toBe(modelId);
    expect(model.provider).toContain(route.split("/")[0]);
  });

  test("covers every route", () => {
    expect(allRoutes).toEqual([
      "anthropic/small",
      "anthropic/large",
      "openai/small",
      "openai/large",
    ]);
  });

  test.each(allRoutes)("%s has a listed price", (route) => {
    expect(priceOf(modelOf(route, { keys }).modelId)).toBeDefined();
  });
});

describe("routes", () => {
  test.each(TASKS)("%s has known routes, none of them twice", (task) => {
    expect(new Set(routes[task]).size).toBe(routes[task].length);
    for (const route of routes[task]) expect(allRoutes).toContain(route);
  });

  test("every task but the judge has a fallback", () => {
    const alone = TASKS.filter((task) => routes[task].length === 1);
    expect(alone).toEqual(["judge"]);
  });

  test("only pages, reports and the judge start on the large model", () => {
    const large = TASKS.filter((task) => routes[task][0].endsWith("/large"));
    expect(large).toEqual(["generate", "research", "judge"]);
  });

  test("the judge never runs on the chat's first model", () => {
    expect(routes.judge).not.toContain(routes.chat[0]);
  });
});

describe("parseRoutes", () => {
  test.each([undefined, "", "  "])("%o is no override", (value) => {
    expect(parseRoutes(value)).toEqual({});
  });

  test("takes pairs, with spaces around them", () => {
    expect(parseRoutes("chat=openai/large, judge = anthropic/large")).toEqual({
      chat: "openai/large",
      judge: "anthropic/large",
    });
  });

  test.each([
    "chat=anthropic/medium",
    "chat=gemini/small",
    "title=anthropic/small",
    "toString=anthropic/small",
    "chat",
    "chat=anthropic/small=x",
    "judge=anthropic/small,",
  ])("refuses %s, naming the tasks and routes", (value) => {
    const parse = () => parseRoutes(value);
    expect(parse).toThrow("Invalid ROUTES pair");
    expect(parse).toThrow(TASKS.join(", "));
    expect(parse).toThrow(allRoutes.join(", "));
  });
});

describe("an override", () => {
  test("goes first and keeps the rest", () => {
    expect(routesFor("chat", { chat: "openai/small" })).toEqual([
      "openai/small",
      "anthropic/small",
      "anthropic/large",
    ]);
  });

  test("repeats no route", () => {
    expect(routesFor("chat", { chat: "anthropic/large" })).toEqual([
      "anthropic/large",
      "anthropic/small",
    ]);
  });

  test("changes its own task's model only", () => {
    const overrides = { chat: "openai/large" } as const;
    const idOf = (task: "chat" | "judge") =>
      modelFor(task, { keys, overrides }).modelId;
    expect(idOf("chat")).toBe("gpt-5.4");
    expect(idOf("judge")).toBe("claude-sonnet-5-5");
  });
});

describe("an outage", () => {
  /** A provider where every model answers with its own id. */
  function provider() {
    const asked: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init: RequestInit) => {
        const { model } = JSON.parse(String(init.body)) as { model: string };
        asked.push(model);
        return Response.json({
          id: "msg_1",
          type: "message",
          role: "assistant",
          model,
          content: [{ type: "text", text: `I am ${model}` }],
          stop_reason: "end_turn",
          stop_sequence: null,
          usage: { input_tokens: 10, output_tokens: 5 },
        });
      }),
    );
    return asked;
  }

  test("of the first model is traced, and the next one answers", async () => {
    const asked = provider();
    const db = vi.fn<(sql: string, params?: unknown[]) => Promise<never[]>>(
      async () => [],
    );
    const outage = "claude-haiku-5-5";
    const model = modelFor("chat", { keys, db, outage });
    const { text, response } = await generateText({ model, prompt: "Hi" });

    expect(text).toBe("I am claude-sonnet-5-5");
    expect(response.modelId).toBe("claude-sonnet-5-5");
    // The failed call never reached the network.
    expect(asked).toEqual(["claude-sonnet-5-5"]);
    // model, ok and error of each trace.
    const traces = db.mock.calls.map(([, params = []]) => [
      params[3],
      params[9],
      params[10],
    ]);
    expect(traces).toEqual([
      ["claude-haiku-5-5", false, "Simulated outage of claude-haiku-5-5"],
      ["claude-sonnet-5-5", true, null],
    ]);
  });

  test("of the provider leaves no model to answer", async () => {
    const asked = provider();
    const model = modelFor("chat", { keys, outage: "anthropic" });
    await expect(
      generateText({ model, prompt: "Hi", maxRetries: 0 }),
    ).rejects.toThrow("Simulated outage of anthropic");
    expect(asked).toEqual([]);
  });

  test("applies to modelOf, which has no fallback", async () => {
    const model = modelOf("anthropic/small", { keys, outage: "anthropic" });
    await expect(
      generateText({ model, prompt: "Hi", maxRetries: 0 }),
    ).rejects.toThrow("Simulated outage of anthropic");
  });
});

describe("a call", () => {
  /** Calls the chat's model against a provider that refuses the key. */
  async function call(db?: () => Promise<never[]>) {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("{}", { status: 401 })),
    );
    const model = modelFor("chat", { keys, db });
    await expect(generateText({ model, prompt: "Hi" })).rejects.toThrow();
  }

  test("is traced in db", async () => {
    const db = vi.fn(async () => []);
    await call(db);
    expect(db).toHaveBeenCalledOnce();
  });

  test("works without db", async () => {
    await call();
    expect(fetch).toHaveBeenCalledOnce();
  });
});
