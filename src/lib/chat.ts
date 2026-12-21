import "server-only";

import { createAnthropic } from "@ai-sdk/anthropic";
import { createOpenAI } from "@ai-sdk/openai";
import { tool, type LanguageModel, type ToolSet } from "ai";

import { config } from "@/lib/config";
import { anthropic, openai, type Model } from "@/lib/providers";
import type { Tool } from "@/lib/tool";
import { runTool } from "@/lib/tools";

// The web chat runs on the AI SDK, while the terminal keeps the loop in
// providers.ts. Both take their default model and their tools from the same
// place, so they agree.

/**
 * A model of CHAT_PROVIDER. "large" answers people: CHAT_MODEL, or the
 * provider's default. "small" is for background work: the provider's cheapest
 * model, whatever CHAT_MODEL says.
 */
export function chatModel(size: "large" | "small" = "large"): LanguageModel {
  const { provider, model } = config.chat;
  const pick = (models: Model[]) =>
    size === "small" ? cheapest(models).id : (model ?? models[0].id);
  if (provider === "openai") {
    const create = createOpenAI({ apiKey: config.openaiApiKey });
    return create(pick(openai().models));
  }
  const create = createAnthropic({ apiKey: config.anthropicApiKey });
  return create(pick(anthropic().models));
}

/** The model with the lowest input and output prices added together. */
function cheapest(models: Model[]): Model {
  const price = (model: Model) => model.inputPrice + model.outputPrice;
  return models.reduce((best, model) =>
    price(model) < price(best) ? model : best,
  );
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
