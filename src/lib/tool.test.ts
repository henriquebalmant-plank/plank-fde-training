import { describe, expect, test, vi } from "vitest";
import { z } from "zod";
import { InvalidInputError, inputSchema, tool } from "./tool";

describe("tool", () => {
  test("run applies the schema's defaults", async () => {
    const greet = tool({
      name: "greet",
      description: "Greets someone. Example: {name: 'Ana'}.",
      input: z.object({
        name: z.string().trim(),
        punctuation: z.string().default("!"),
      }),
      async run({ name, punctuation }) {
        return `Hello, ${name}${punctuation}`;
      },
    });
    expect(await greet.run({ name: " Ana " })).toBe("Hello, Ana!");
  });

  test("run rejects input the schema refuses, without running", async () => {
    const run = vi.fn(async () => "ran");
    const double = tool({
      name: "double",
      description: "Doubles a number.",
      input: z.object({ n: z.number() }),
      run,
    });
    const result = double.run({ n: "21" } as never);
    await expect(result).rejects.toThrow(InvalidInputError);
    await expect(result).rejects.toThrow(/^Invalid input for double:\n[^]*n/);
    expect(run).not.toHaveBeenCalled();
  });
});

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
