// The tool registry: what the model may call, with a description and an input
// schema beside the code that runs it. It imports neither `server-only` nor
// `@/lib/config`, because the terminal chat (cli/chat.ts) loads it outside
// Next.js; its dependencies come in through `createTools`' options.
import { z } from "zod";
import { calculator } from "./tools/calculator";
import { saveNoteTool } from "./tools/notes";
import { readUrlTool, webSearchTool } from "./tools/web";
import type { Tool } from "./tools/define";

export { tool, type Tool } from "./tools/define";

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
  const { braveKey, fetch, query } = options;
  return [
    calculator,
    // read_url always uses its own guarded connection, never options.fetch:
    // a plain fetch would skip the DNS-rebinding check.
    readUrlTool(),
    saveNoteTool(query),
    ...(braveKey ? [webSearchTool({ key: braveKey, fetch })] : []),
  ];
}

/**
 * Runs the named tool on the model's input. Never throws: an unknown tool,
 * input its schema rejects, or a throw from the tool comes back as a failed
 * result whose text tells the model what went wrong.
 */
export async function runTool(
  tools: Tool[],
  name: string,
  input: unknown,
): Promise<{ result: string; failed: boolean }> {
  const found = tools.find((t) => t.name === name);
  if (!found) {
    const names = tools.map((t) => t.name).join(", ") || "none";
    return {
      failed: true,
      result: `There is no tool named "${name}". Available tools: ${names}.`,
    };
  }
  const parsed = found.input.safeParse(input);
  if (!parsed.success) {
    return {
      failed: true,
      result: cap(
        `Invalid input for ${name}:\n${z.prettifyError(parsed.error)}`,
      ),
    };
  }
  try {
    return { failed: false, result: cap(await found.run(parsed.data)) };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return { failed: true, result: cap(`${name} failed: ${message}`) };
  }
}

/** The longest tool result sent back: a read_url page plus its wrapper fits. */
export const MAX_RESULT_CHARS = 10_000;

function cap(text: string): string {
  if (text.length <= MAX_RESULT_CHARS) return text;
  // Don't end on half of a surrogate pair.
  const cut = text.slice(0, MAX_RESULT_CHARS).replace(/[\ud800-\udbff]$/, "");
  return `${cut}\n[cut at ${MAX_RESULT_CHARS} characters]`;
}
