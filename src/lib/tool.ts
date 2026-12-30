// The Tool type, the tool() helper and a tool's JSON Schema, in a module of
// their own so tool modules can import them without importing the registry
// (src/lib/tools.ts), which imports the tool modules.
import { z } from "zod";

import { currentActor } from "./actor";
import { permits, type Role } from "./roles";

type Definition<S extends z.ZodObject> = {
  /** snake_case, e.g. "calculator". */
  name: string;
  /** Says when to call it, with an example. */
  description: string;
  /** The least role that may run it, checked on every run. */
  access: Role;
  input: S;
  /** Gets the parsed input. Returns text for the model; throws to fail. */
  run(input: z.output<S>): Promise<string>;
};

export type Tool<S extends z.ZodObject = z.ZodObject> = Omit<
  Definition<S>,
  "run"
> & {
  /**
   * Checks the current actor's role, parses the input with the schema, so
   * defaults apply to every caller, then runs the tool. Rejects with
   * AccessError or InvalidInputError when either refuses.
   */
  // Method syntax on purpose: it makes `input` bivariant, so a Tool<ZodObject>
  // with a specific shape fits in a Tool[].
  run(input: z.input<S>): Promise<string>;
};

/** The input doesn't fit the tool's schema. The message says why. */
export class InvalidInputError extends Error {
  override name = "InvalidInputError";
}

/** The actor's role is below the tool's. The message is for the model. */
export class AccessError extends Error {
  override name = "AccessError";
}

/** Defines a tool, typing `run`'s input from the schema. */
export function tool<S extends z.ZodObject>(
  definition: Definition<S>,
): Tool<S> {
  return {
    ...definition,
    async run(input) {
      // Before the input is used, and whatever offered the tool: what the
      // model read can make it ask for anything.
      const { role } = currentActor();
      if (!permits(role, definition.access)) {
        throw new AccessError(
          `${definition.name} needs the ${definition.access} role, and this person has the ${role} role. Nothing was done. Tell the person, and don't try again.`,
        );
      }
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
