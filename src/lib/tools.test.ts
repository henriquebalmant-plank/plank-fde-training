import { describe, expect, test } from "vitest";
import { z } from "zod";
import { SECTIONS } from "./knowledge";
import { tool } from "./tool";
import {
  MAX_RESULT_CHARS,
  customerTools,
  employeeTools,
  runTool,
  type Query,
} from "./tools";

const db: Query = async () => [];

const names = (tools: { name: string }[]) => tools.map((t) => t.name);

describe("employeeTools", () => {
  test("registers web_search only with a Brave key", () => {
    const always = [
      "calculator",
      "find",
      "ls",
      "cat",
      "grep",
      "read_url",
      "save_note",
      "find_contact",
    ];
    expect(names(employeeTools({ db }))).toEqual(always);
    expect(names(employeeTools({ db, braveKey: "key" }))).toEqual([
      ...always,
      "web_search",
    ]);
  });

  test("registers the ticket tools only with a token and a repository", () => {
    const github = { token: "t", repo: "acme/desk" };
    expect(names(employeeTools({ db, github })).slice(-3)).toEqual([
      "find_ticket",
      "file_ticket",
      "comment_on_ticket",
    ]);
    const without = names(employeeTools({ db }));
    for (const partial of [{ token: "t" }, { repo: "acme/desk" }, {}]) {
      expect(names(employeeTools({ db, github: partial }))).toEqual(without);
    }
  });

  test("sees every section", async () => {
    const { result } = await runTool(employeeTools({ db }), "ls", {});
    expect(result.split("\n")).toEqual(SECTIONS.map((name) => `${name}/`));
  });

  test("gives every tool a unique snake_case name and a description", () => {
    const tools = employeeTools({
      db,
      braveKey: "key",
      github: { token: "t", repo: "acme/desk" },
    });
    expect(new Set(names(tools)).size).toBe(tools.length);
    for (const t of tools) {
      expect(t.name).toMatch(/^[a-z][a-z0-9_]*$/);
      expect(t.description.length).toBeGreaterThan(20);
    }
  });
});

describe("customerTools", () => {
  test("has no notes, no contacts, no web search and no tickets, whatever it is given", () => {
    const github = { token: "t", repo: "acme/desk" };
    const options = { db, braveKey: "key", github };
    expect(names(customerTools(options))).toEqual([
      "calculator",
      "find",
      "ls",
      "cat",
      "grep",
      "read_url",
    ]);
  });

  test("sees only what a customer may read", async () => {
    const { result } = await runTool(customerTools({ db }), "ls", {});
    expect(result).toBe("faq/\npolicies/");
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
