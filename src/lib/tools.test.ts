import { describe, expect, test } from "vitest";
import { z } from "zod";
import { actingAs } from "./fixtures/acting";
import { SECTIONS } from "./knowledge";
import type { Role } from "./roles";
import { tool } from "./tool";
import { MAX_RESULT_CHARS, runTool, toolsFor, type Query } from "./tools";
import { saveNoteTool } from "./tools/notes";

const db: Query = async () => [];
const github = { token: "t", repo: "acme/desk" };
/** Every option that adds a tool. */
const everything = { db, braveKey: "key", github };

const names = (tools: { name: string }[]) => tools.map((t) => t.name);

const PUBLIC = ["calculator", "find", "ls", "cat", "grep", "read_url"];
const READS = [...PUBLIC, "find_contact", "web_search", "find_ticket"];
const ALL = [
  ...PUBLIC,
  "save_note",
  "find_contact",
  "web_search",
  "find_ticket",
  "file_ticket",
  "comment_on_ticket",
];

describe("toolsFor", () => {
  test.each<[Role, string[]]>([
    ["public", PUBLIC],
    ["viewer", READS],
    ["agent", ALL],
    ["admin", ALL],
  ])("offers the %s role its tools, whatever it is given", (role, expected) => {
    expect(names(toolsFor(role, everything))).toEqual(expected);
  });

  test("leaves out web_search and the ticket tools without their settings", () => {
    const without = ALL.filter(
      (name) => name !== "web_search" && !name.endsWith("_ticket"),
    );
    for (const partial of [{ token: "t" }, { repo: "acme/desk" }, {}]) {
      const tools = toolsFor("admin", { db, github: partial });
      expect(names(tools)).toEqual(without);
    }
  });

  test("shows the public a customer's sections, and a viewer every one", async () => {
    const ls = async (role: Role) =>
      (await runTool(actingAs(role, toolsFor(role, { db })), "ls", {})).result;
    expect(await ls("public")).toBe("faq/\npolicies/");
    expect(await ls("viewer")).toBe(
      SECTIONS.map((name) => `${name}/`).join("\n"),
    );
  });

  test("a viewer's knowledge tools refuse the public", async () => {
    const tools = toolsFor("viewer", { db });
    for (const [name, input] of [
      ["find", { query: "salary" }],
      ["ls", {}],
      ["cat", { path: "policies/refunds" }],
      ["grep", { pattern: "salary" }],
    ] as const) {
      const { failed, result } = await runTool(tools, name, input);
      expect(failed).toBe(true);
      expect(result).toMatch(`${name} needs the viewer role`);
    }
  });

  test("gives every tool a unique snake_case name and a description", () => {
    const tools = toolsFor("admin", everything);
    expect(new Set(names(tools)).size).toBe(tools.length);
    for (const t of tools) {
      expect(t.name).toMatch(/^[a-z][a-z0-9_]*$/);
      expect(t.description.length).toBeGreaterThan(20);
    }
  });
});

const double = tool({
  name: "double",
  access: "public",
  description: "Doubles a number. Call it to double, e.g. 21 gives 42.",
  input: z.object({ n: z.number() }),
  async run({ n }) {
    return String(n * 2);
  },
});

const broken = tool({
  name: "broken",
  access: "public",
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

  test("a role below the tool's fails with a sentence for the model", async () => {
    const refused = await runTool([saveNoteTool(db)], "save_note", {
      text: "x",
    });
    expect(refused).toEqual({
      failed: true,
      result:
        "save_note needs the agent role, and this person has the public role. Nothing was done. Tell the person, and don't try again.",
    });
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
      access: "public",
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
