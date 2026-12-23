import "server-only";

import { createAnthropic } from "@ai-sdk/anthropic";
import { createOpenAI } from "@ai-sdk/openai";
import { tool, type LanguageModel, type ToolSet } from "ai";

import { config } from "@/lib/config";
import { query } from "@/lib/db";
import { anthropic, cheapest, openai, type Model } from "@/lib/providers";
import type { Tool } from "@/lib/tool";
import { runTool } from "@/lib/tools";
import { traced } from "@/lib/tracing";

// The web chat runs on the AI SDK, while the terminal keeps the loop in
// providers.ts. Both take their default model and their tools from the same
// place, so they agree.

/**
 * A model of CHAT_PROVIDER. "large" answers people: CHAT_MODEL, or the
 * provider's default. "small" is for background work: the provider's cheapest
 * model, whatever CHAT_MODEL says. Every call is recorded (src/lib/tracing.ts);
 * withTrace around it says who it is for.
 */
export function chatModel(
  size: "large" | "small" = "large",
): Exclude<LanguageModel, string> {
  const { provider, model } = config.chat;
  const pick = (models: Model[]) =>
    size === "small" ? cheapest(models).id : (model ?? models[0].id);
  if (provider === "openai") {
    const create = createOpenAI({ apiKey: config.openaiApiKey });
    return traced(create(pick(openai().models)), query);
  }
  const create = createAnthropic({ apiKey: config.anthropicApiKey });
  return traced(create(pick(anthropic().models)), query);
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
