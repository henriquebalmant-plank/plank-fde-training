import { describe, expect, test } from "vitest";
import { z } from "zod";
import { createTools, inputSchema, tool, type Query } from "./tools";

const query: Query = async () => [];

describe("inputSchema", () => {
  test("is an object schema with properties and required fields", () => {
    const echo = tool({
      name: "echo",
      description: "Repeats text. Example: {text: 'hi'}.",
      input: z.object({
        text: z.string().describe("What to repeat."),
        times: z.number().int().optional(),
      }),
      async run({ text, times }) {
        return text.repeat(times ?? 1);
      },
    });
    const schema = inputSchema(echo);
    expect(schema).toMatchObject({
      type: "object",
      properties: {
        text: { type: "string", description: "What to repeat." },
        times: { type: "integer" },
      },
      required: ["text"],
    });
    expect(schema).not.toHaveProperty("$schema");
  });

  test("leaves a field with a default out of required", () => {
    const greet = tool({
      name: "greet",
      description: "Greets someone. Example: {name: 'Ana'}.",
      input: z.object({
        name: z.string(),
        punctuation: z.string().default("!"),
      }),
      async run({ name, punctuation }) {
        return `Hello, ${name}${punctuation}`;
      },
    });
    expect(inputSchema(greet)).toMatchObject({ required: ["name"] });
  });
});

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
