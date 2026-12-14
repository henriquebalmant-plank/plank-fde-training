// The Tool type and the tool() helper, in a module of their own so tool
// modules can import them without importing the registry (src/lib/tools.ts),
// which imports the tool modules.
import type { z } from "zod";

/** Run's result is text for the model. Throw to report a failure. */
export type Tool<S extends z.ZodObject = z.ZodObject> = {
  /** snake_case, e.g. "calculator". */
  name: string;
  /** Says when to call it, with an example. */
  description: string;
  /** The tool loop parses the model's input with it first. */
  input: S;
  // Method syntax on purpose: it makes `input` bivariant, so a Tool<ZodObject>
  // with a specific shape fits in a Tool[].
  run(input: z.infer<S>): Promise<string>;
};

/** Defines a tool, typing `run`'s input from the schema. */
export function tool<S extends z.ZodObject>(definition: Tool<S>): Tool<S> {
  return definition;
}
