// The Tool type, the tool() helper and a tool's JSON Schema, in a module of
// their own so tool modules can import them without importing the registry
// (src/lib/tools.ts), which imports the tool modules.
import { z } from "zod";

type Definition<S extends z.ZodObject> = {
  /** snake_case, e.g. "calculator". */
  name: string;
  /** Says when to call it, with an example. */
  description: string;
  input: S;
  /** Gets the parsed input. Returns text for the model; throws to fail. */
  run(input: z.output<S>): Promise<string>;
};

export type Tool<S extends z.ZodObject = z.ZodObject> = Omit<
  Definition<S>,
  "run"
> & {
  /**
   * Parses the input with the schema, so defaults apply to every caller, then
   * runs the tool. Rejects with InvalidInputError when the schema refuses it.
   */
  // Method syntax on purpose: it makes `input` bivariant, so a Tool<ZodObject>
  // with a specific shape fits in a Tool[].
  run(input: z.input<S>): Promise<string>;
};

/** The input doesn't fit the tool's schema. The message says why. */
export class InvalidInputError extends Error {
  override name = "InvalidInputError";
}

/** Defines a tool, typing `run`'s input from the schema. */
export function tool<S extends z.ZodObject>(
  definition: Definition<S>,
): Tool<S> {
  return {
    ...definition,
    async run(input) {
      const parsed = definition.input.safeParse(input);
      if (!parsed.success) {
        throw new InvalidInputError(
          `Invalid input for ${definition.name}:\n${z.prettifyError(parsed.error)}`,
        );
      }
      return definition.run(parsed.data);
    },
  };
}

/** JSON Schema for the tool's input, via z.toJSONSchema. */
export function inputSchema(tool: Tool): Record<string, unknown> {
  // The model writes the input, so describe what parsing accepts ("input"):
  // a field with a default is optional. Providers want the schema object
  // itself, without the `$schema` dialect key.
  const { $schema: _dialect, ...schema } = z.toJSONSchema(tool.input, {
    io: "input",
  });
  void _dialect;
  return schema;
}
