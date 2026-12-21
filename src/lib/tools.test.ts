import { describe, expect, test } from "vitest";
import { z } from "zod";
import { inputSchema, tool } from "./tool";
import { MAX_RESULT_CHARS, createTools, runTool, type Query } from "./tools";

const query: Query = async () => [];

describe("createTools", () => {
  test("registers web_search only with a Brave key", () => {
    expect(createTools({ query }).map((t) => t.name)).toEqual([
      "calculator",
      "read_url",
      "save_note",
    ]);
    expect(createTools({ query, braveKey: "key" }).map((t) => t.name)).toEqual([
      "calculator",
      "read_url",
      "save_note",
      "web_search",
    ]);
  });

  test("registers the calculator first", () => {
    const tools = createTools({ query });
    expect(tools[0].name).toBe("calculator");
    expect(inputSchema(tools[0])).toMatchObject({
      type: "object",
      required: ["expression"],
    });
  });

  test("gives every tool a unique snake_case name and a description", () => {
    const tools = createTools({ query, braveKey: "key" });
    const names = tools.map((t) => t.name);
    expect(new Set(names).size).toBe(names.length);
    for (const t of tools) {
      expect(t.name).toMatch(/^[a-z][a-z0-9_]*$/);
      expect(t.description.length).toBeGreaterThan(20);
    }
  });
});

const double = tool({
  name: "double",
  description: "Doubles a number. Call it to double, e.g. 21 gives 42.",
  input: z.object({ n: z.number() }),
  async run({ n }) {
    return String(n * 2);
  },
});

const broken = tool({
  name: "broken",
  description: "Always fails.",
  input: z.object({}),
  async run() {
    throw new Error("disk full");
  },
});

describe("runTool", () => {
  test("runs the tool on parsed input", async () => {
    expect(await runTool([double], "double", { n: 21 })).toEqual({
      failed: false,
      result: "42",
    });
  });

  test("an unknown tool fails and lists the tools there are", async () => {
    expect(await runTool([double, broken], "triple", { n: 1 })).toEqual({
      failed: true,
      result:
        'There is no tool named "triple". Available tools: double, broken.',
    });
  });

  test("input the schema rejects fails without running the tool", async () => {
    const { failed, result } = await runTool([double], "double", { n: "21" });
    expect(failed).toBe(true);
    expect(result).toMatch(/^Invalid input for double:/);
    expect(result).toContain("n");
  });

  test("a throw comes back as a failed result", async () => {
    expect(await runTool([broken], "broken", {})).toEqual({
      failed: true,
      result: "broken failed: disk full",
    });
  });
});

describe("runTool result cap", () => {
  test("cuts a long result and says so", async () => {
    const long = tool({
      name: "long",
      description: "Returns a lot of text, for the cap test.",
      input: z.object({}),
      async run() {
        return "a".repeat(MAX_RESULT_CHARS + 50);
      },
    });
    const { result, failed } = await runTool([long], "long", {});
    expect(failed).toBe(false);
    expect(result).toBe(
      `${"a".repeat(MAX_RESULT_CHARS)}\n[cut at ${MAX_RESULT_CHARS} characters]`,
    );
  });
});
