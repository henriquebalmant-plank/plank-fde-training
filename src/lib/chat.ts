import "server-only";

import { createAnthropic } from "@ai-sdk/anthropic";
import { createOpenAI } from "@ai-sdk/openai";
import type { LanguageModel } from "ai";

import { config } from "@/lib/config";
import { query } from "@/lib/db";
import { anthropic, cheapest, openai, type Model } from "@/lib/providers";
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
