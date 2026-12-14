import Anthropic from "@anthropic-ai/sdk";
import OpenAI from "openai";

// No `server-only` and no `@/lib/config` here: the terminal chat (cli/)
// loads this module as plain Node, outside Next.js. Callers pass the key.

export type Message = { role: "user" | "assistant"; content: string };
export type Effort = "low" | "medium" | "high";

export type Completion = {
  model: string;
  system: string;
  messages: Message[];
  maxTokens: number;
  temperature?: number;
  effort?: Effort;
};

export type Usage = { inputTokens: number; outputTokens: number };

/** Published prices in US dollars per million tokens. */
export type Model = { id: string; inputPrice: number; outputPrice: number };

export type Provider = {
  name: "anthropic" | "openai";
  /** The first model is the default. */
  models: Model[];
  stream(
    completion: Completion,
    onText: (text: string) => void,
  ): Promise<Usage>;
};

export type ProviderOptions = { apiKey?: string; fetch?: typeof fetch };

const MAX_RETRIES = 3;

/** Creates the SDK client on first use, so a missing key fails at the request. */
function lazy<T>(create: () => T): () => T {
  let client: T | undefined;
  return () => (client ??= create());
}

// https://platform.claude.com/docs/en/about-claude/pricing (Haiku 5.5: prompts up to 100K tokens)
const ANTHROPIC_MODELS: Model[] = [
  { id: "claude-haiku-5-5", inputPrice: 0.1, outputPrice: 0.5 },
  { id: "claude-sonnet-5-5", inputPrice: 2, outputPrice: 10 },
  { id: "claude-opus-5-5", inputPrice: 4, outputPrice: 20 },
];

// https://developers.openai.com/api/docs/pricing (standard tier; gpt-5.4 under 272K context)
const OPENAI_MODELS: Model[] = [
  { id: "gpt-5.4-mini", inputPrice: 0.75, outputPrice: 4.5 },
  { id: "gpt-5.4-nano", inputPrice: 0.2, outputPrice: 1.25 },
  { id: "gpt-5.4", inputPrice: 2.5, outputPrice: 15 },
];

export function anthropic(options: ProviderOptions = {}): Provider {
  const client = lazy(
    () =>
      new Anthropic({
        apiKey: options.apiKey,
        fetch: options.fetch,
        maxRetries: MAX_RETRIES,
      }),
  );

  return {
    name: "anthropic",
    models: ANTHROPIC_MODELS,
    async stream(completion, onText) {
      const stream = client().messages.stream({
        model: completion.model,
        system: completion.system,
        messages: completion.messages,
        max_tokens: completion.maxTokens,
        ...(completion.temperature !== undefined && {
          temperature: completion.temperature,
        }),
        ...(completion.effort && {
          output_config: { effort: completion.effort },
        }),
      });

      const usage: Usage = { inputTokens: 0, outputTokens: 0 };
      for await (const event of stream) {
        if (event.type === "message_start") {
          usage.inputTokens = event.message.usage.input_tokens;
        } else if (event.type === "message_delta") {
          // The final event's counts win; message_start's input is the fallback.
          usage.inputTokens = event.usage.input_tokens ?? usage.inputTokens;
          usage.outputTokens = event.usage.output_tokens;
        } else if (
          event.type === "content_block_delta" &&
          event.delta.type === "text_delta"
        ) {
          onText(event.delta.text);
        }
      }
      return usage;
    },
  };
}

export function openai(options: ProviderOptions = {}): Provider {
  const client = lazy(
    () =>
      new OpenAI({
        apiKey: options.apiKey,
        fetch: options.fetch,
        maxRetries: MAX_RETRIES,
      }),
  );

  return {
    name: "openai",
    models: OPENAI_MODELS,
    async stream(completion, onText) {
      const stream = await client().responses.create({
        model: completion.model,
        instructions: completion.system,
        input: completion.messages,
        max_output_tokens: completion.maxTokens,
        stream: true,
        ...(completion.temperature !== undefined && {
          temperature: completion.temperature,
        }),
        ...(completion.effort && {
          reasoning: { effort: completion.effort },
        }),
      });

      for await (const event of stream) {
        switch (event.type) {
          case "response.output_text.delta":
            onText(event.delta);
            break;
          case "response.completed":
          case "response.incomplete": {
            const usage = event.response.usage;
            return {
              inputTokens: usage?.input_tokens ?? 0,
              outputTokens: usage?.output_tokens ?? 0,
            };
          }
          case "response.failed":
            throw new Error(
              event.response.error?.message ?? "OpenAI response failed",
            );
          case "error":
            throw new Error(event.message);
        }
      }
      throw new Error("OpenAI stream ended without a final response");
    },
  };
}
