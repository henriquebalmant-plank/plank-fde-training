// The tool registry: what the model may call, with a description and an input
// schema beside the code that runs it. It imports neither `server-only` nor
// `@/lib/config`, because the terminal chat (cli/chat.ts) loads it outside
// Next.js; its dependencies come in through `createTools`' options.
import { z } from "zod";
import { calculator } from "./tools/calculator";

/** Run's result is text for the model. Throw to report a failure. */
export type Tool<S extends z.ZodType = z.ZodType> = {
  /** snake_case, e.g. "calculator". */
  name: string;
  /** Says when to call it, with an example. */
  description: string;
  /** A z.object(...). The tool loop parses the model's input with it first. */
  input: S;
  // Method syntax on purpose: it makes `input` bivariant, so a Tool<ZodObject>
  // fits in a Tool[].
  run(input: z.infer<S>): Promise<string>;
};

/** Defines a tool, typing `run`'s input from the schema. */
export function tool<S extends z.ZodType>(definition: Tool<S>): Tool<S> {
  return definition;
}

/** JSON Schema for the tool's input, via z.toJSONSchema. */
export function inputSchema(tool: Tool): Record<string, unknown> {
  // Providers want the schema object itself, without the `$schema` dialect key.
  const { $schema: _dialect, ...schema } = z.toJSONSchema(tool.input);
  void _dialect;
  return schema;
}

/** The Day 5 query shape. */
export type Query = <
  T extends Record<string, unknown> = Record<string, unknown>,
>(
  text: string,
  params?: unknown[],
) => Promise<T[]>;

export type ToolOptions = {
  /** For save_note. */
  query: Query;
  /** web_search is registered only when this is set. */
  braveKey?: string;
  /** For tests. */
  fetch?: typeof fetch;
};

/** calculator, read_url, save_note, and web_search when braveKey is set. */
export function createTools(options: ToolOptions): Tool[] {
  void options; // read_url, save_note and web_search use it when they land.
  return [calculator];
}
