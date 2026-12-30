import { beforeEach, describe, expect, test, vi } from "vitest";
import { z } from "zod";
import { asOperator, withActor } from "./actor";
import { AccessError, InvalidInputError, inputSchema, tool } from "./tool";

describe("tool", () => {
  test("run applies the schema's defaults", async () => {
    const greet = tool({
      name: "greet",
      access: "public",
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
      access: "public",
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

describe("access", () => {
  const run = vi.fn(async () => "ran");
  const write = tool({
    name: "write",
    access: "agent",
    description: "Writes.",
    input: z.object({ n: z.number() }),
    run,
  });
  beforeEach(() => run.mockClear());

  test.each(["public", "viewer"] as const)(
    "refuses the %s role without running",
    async (role) => {
      const result = withActor({ role }, () => write.run({ n: 1 }));
      await expect(result).rejects.toThrow(AccessError);
      await expect(result).rejects.toThrow(
        `write needs the agent role, and this person has the ${role} role.`,
      );
      expect(run).not.toHaveBeenCalled();
    },
  );

  test("refuses when nobody set an actor", async () => {
    await expect(write.run({ n: 1 })).rejects.toThrow(AccessError);
    expect(run).not.toHaveBeenCalled();
  });

  test("lets the tool's role and those above it run it", async () => {
    const agent = withActor({ role: "agent" }, () => write.run({ n: 1 }));
    expect(await agent).toBe("ran");
    expect(await asOperator(() => write.run({ n: 1 }))).toBe("ran");
  });

  test("checks the role before the input", async () => {
    await expect(write.run({ n: "1" } as never)).rejects.toThrow(AccessError);
  });
});

describe("inputSchema", () => {
  test("is an object schema with properties and required fields", () => {
    const echo = tool({
      name: "echo",
      access: "public",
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
      access: "public",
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
