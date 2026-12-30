// The registry's tools for the AI SDK, which runs the web chat and the evals.
// This file imports neither `server-only` nor `@/lib/config` and uses relative
// imports, because `pnpm eval` (cli/eval.ts) loads it as plain Node.
import { tool, type ToolSet } from "ai";

import { withActor } from "./actor";
import type { Actor } from "./roles";
import type { Tool } from "./tool";
import { runTool } from "./tools";

/**
 * The registry's tools in the AI SDK's shape, keyed by tool name. Each call
 * runs as this actor: a later step of a streamed reply can start outside the
 * request's async context, where there would be none.
 */
export function chatTools(tools: Tool[], actor: Actor): ToolSet {
  return Object.fromEntries(
    tools.map(({ name, description, input }) => [
      name,
      tool({
        description,
        inputSchema: input,
        // Through runTool, which caps the result. Throwing on a failure makes
        // the message part end in "output-error"; the model still reads why.
        execute: async (args) => {
          const { result, failed } = await withActor(actor, () =>
            runTool(tools, name, args),
          );
          if (failed) throw new Error(result);
          return result;
        },
      }),
    ]),
  );
}
