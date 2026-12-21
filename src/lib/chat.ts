import "server-only";

import { createAnthropic } from "@ai-sdk/anthropic";
import { createOpenAI } from "@ai-sdk/openai";
import { tool, type LanguageModel, type ToolSet } from "ai";

import { config } from "@/lib/config";
import { anthropic, openai } from "@/lib/providers";
import { runTool, type Tool } from "@/lib/tools";

// The web chat runs on the AI SDK, while the terminal keeps the loop in
// providers.ts. Both take their default model and their tools from the same
// place, so they agree.

/** CHAT_MODEL, or the default model of CHAT_PROVIDER. */
export function chatModel(): LanguageModel {
  const { provider, model } = config.chat;
  if (provider === "openai") {
    const create = createOpenAI({ apiKey: config.openaiApiKey });
    return create(model ?? openai().models[0].id);
  }
  const create = createAnthropic({ apiKey: config.anthropicApiKey });
  return create(model ?? anthropic().models[0].id);
}

/** The registry's tools in the AI SDK's shape, keyed by tool name. */
export function chatTools(tools: Tool[]): ToolSet {
  return Object.fromEntries(
    tools.map(({ name, description, input }) => [
      name,
      tool({
        description,
        inputSchema: input,
        // Through runTool, which caps the result. Throwing on a failure makes
        // the message part end in "output-error"; the model still reads why.
        execute: async (args) => {
          const { result, failed } = await runTool(tools, name, args);
          if (failed) throw new Error(result);
          return result;
        },
      }),
    ]),
  );
}
