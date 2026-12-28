import { MockLanguageModelV4 } from "ai/test";
import { beforeEach, describe, expect, test } from "vitest";

import messages from "../content/eval/intake.json";
import type { ConcreteModel, Route } from "../src/lib/routing";
import { traced } from "../src/lib/tracing";
import { query } from "./db";
import { compare, parseFlags, type Options } from "./routes";

/** As inside a JSON string. The message is JSON in a prompt that is JSON too. */
const escaped = (text: string) => JSON.stringify(text).slice(1, -1);

const IDS: Record<Route, string> = {
  "anthropic/small": "claude-haiku-5-5",
  "anthropic/large": "claude-sonnet-5-5",
  "openai/small": "gpt-5.4-nano",
  "openai/large": "gpt-5.4",
};

/** A traced model that gives this text, 10,000 tokens in and 1,000 out. */
function saying(modelId: string, reply: (prompt: string) => string) {
  const model = new MockLanguageModelV4({
    modelId,
    doGenerate: async ({ prompt }) => ({
      content: [{ type: "text", text: reply(JSON.stringify(prompt)) }],
      finishReason: { unified: "stop", raw: undefined },
      usage: {
        inputTokens: {
          total: 10_000,
          noCache: 10_000,
          cacheRead: 0,
          cacheWrite: 0,
        },
        outputTokens: { total: 1000, text: 1000, reasoning: 0 },
      },
      warnings: [],
    }),
  });
  return traced(model, query);
}

/** Gives every message its right team, and always high as the priority. */
const triaging = (route: Route) =>
  saying(IDS[route], (prompt) => {
    const found = messages.find(({ message }) =>
      prompt.includes(escaped(escaped(message.slice(0, 40)))),
    );
    return JSON.stringify({
      title: "A title",
      body: "A body",
      team: found?.team,
      priority: "high",
    });
  });

/** Runs compare and gives back the lines it printed, and its error. */
async function run(options: Partial<Options>) {
  const lines: string[] = [];
  let error: unknown;
  try {
    await compare({
      tasks: ["triage"],
      providers: ["anthropic", "openai"],
      runs: 1,
      db: query,
      keys: { anthropic: "key" },
      model: triaging,
      judge: () => {
        throw new Error("Only chat has a judge");
      },
      print: (line) => lines.push(line),
      ...options,
    });
  } catch (thrown) {
    error = thrown;
  }
  return { lines, error };
}

const rowsOf = (lines: string[]) =>
  lines.filter((line) => /^\| (chat|extract|triage) /.test(line));

beforeEach(async () => {
  await query("delete from traces");
});

describe("compare", () => {
  test("measures each route from its own traces, and says which has no key", async () => {
    // An older call under the same name isn't part of this run.
    await query(
      `insert into traces (at, tenant, name, model, input, output, cached, dollars, ms, ok)
       values (now() - interval '1 hour', 'routes', 'triage anthropic/small', 'm', 0, 0, 0, 50, 99000, true)`,
    );
    const { lines, error } = await run({ runs: 2 });

    expect(error).toBeUndefined();
    // Every team and 10 of the 32 priorities are right: 20 scores of 1 and 44
    // of 0.5. Haiku costs $0.0015 a call.
    expect(rowsOf(lines)).toEqual([
      "| triage | anthropic | small | claude-haiku-5-5 | 0.66 | 0.23 | $0.0015 | 0.0 s |",
      expect.stringMatching(
        /^\| triage \| anthropic \| large \| claude-sonnet-5-5 \| 0\.66 \| 0\.23 \| \$0\.\d{4} \| 0\.0 s \|$/,
      ),
      "| triage | openai | small | gpt-5.4-nano | no key | no key | no key | no key |",
      "| triage | openai | large | gpt-5.4 | no key | no key | no key | no key |",
    ]);
    expect(lines.at(-1)).toMatch(/^\n128 model calls, \$2\.\d{4}$/);
    expect(
      await query(
        `select tenant, name, count(*)::int as calls from traces
         where at > now() - interval '30 minutes'
         group by tenant, name order by name desc`,
      ),
    ).toEqual([
      { tenant: "routes", name: "triage anthropic/small", calls: 64 },
      { tenant: "routes", name: "triage anthropic/large", calls: 64 },
    ]);
  });

  test("the judge's calls are in the total, not in the judged model's row", async () => {
    const judge = saying("claude-sonnet-5-5", () =>
      JSON.stringify({ reason: "Fine.", score: 0.75 }),
    );
    const { lines, error } = await run({
      tasks: ["chat"],
      providers: ["anthropic"],
      model: (route) => saying(IDS[route], () => "Ask finance."),
      judge: () => judge,
    });

    expect(error).toBeUndefined();
    // The 4 cases that need a tool score 0 without the judge: 30 of 34 get 0.75.
    expect(rowsOf(lines)[0]).toMatch(
      /^\| chat \| anthropic \| small \| claude-haiku-5-5 \| 0\.66 \| 0\.25 \|/,
    );
    expect(
      await query(
        `select name, prompt, model, count(*)::int as calls from traces
         where tenant = 'routes' group by name, prompt, model order by name`,
      ),
    ).toEqual([
      {
        name: "chat anthropic/large",
        prompt: null,
        model: "claude-sonnet-5-5",
        calls: 34,
      },
      {
        name: "chat anthropic/small",
        prompt: null,
        model: "claude-haiku-5-5",
        calls: 34,
      },
      { name: "judge", prompt: null, model: "claude-sonnet-5-5", calls: 60 },
    ]);
    expect(lines.at(-1)).toContain("128 model calls");
  });

  test("a failure that isn't a missing key ends the run, with the bill so far", async () => {
    const broken = (route: Route): ConcreteModel =>
      route === "anthropic/small"
        ? triaging(route)
        : traced(
            new MockLanguageModelV4({
              modelId: IDS[route],
              doGenerate: async () => {
                throw new Error("The provider is down");
              },
            }),
            query,
          );
    const { lines, error } = await run({ model: broken });

    expect(error).toEqual(new Error("The provider is down"));
    expect(rowsOf(lines)).toHaveLength(1);
    expect(lines.at(-1)).toContain("36 model calls");
  });

  test("with no key at all, it makes no call and leaves the database closed", async () => {
    const { lines, error } = await run({
      tasks: ["chat", "extract", "triage"],
      keys: {},
      db: async () => {
        throw new Error("Opened");
      },
    });
    expect(error).toBeUndefined();
    expect(rowsOf(lines)).toHaveLength(12);
    expect(rowsOf(lines).every((line) => line.includes("no key"))).toBe(true);
    expect(lines.at(-1)).toBe("\n0 model calls, $0.0000");
  });
});

describe("parseFlags", () => {
  test("measures everything once by default", () => {
    expect(parseFlags([])).toEqual({
      tasks: ["chat", "extract", "triage"],
      providers: ["anthropic", "openai"],
      runs: 1,
    });
    expect(
      parseFlags(["--task", "triage", "--provider", "openai", "--runs", "2"]),
    ).toEqual({ tasks: ["triage"], providers: ["openai"], runs: 2 });
  });

  test.each([
    [["--task", "read"], "--task must be one of: chat, extract, triage"],
    [["--provider", "google"], "--provider must be one of: anthropic, openai"],
    [["--runs", "0"], "--runs must be"],
    [["--runs", "11"], "--runs must be"],
    [["--runs", "1.5"], "--runs must be"],
  ])("refuses %j", (args, message) => {
    expect(() => parseFlags(args)).toThrow(message);
  });
});
