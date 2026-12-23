import Anthropic from "@anthropic-ai/sdk";
import OpenAI from "openai";

import { inputSchema, type Tool } from "./tool";
import { runTool } from "./tools";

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
  /** Tools the model may call. The provider runs them and loops. */
  tools?: Tool[];
};

/** One tool call the model made, and what went back to it. */
export type ToolCall = {
  name: string;
  input: unknown;
  /** The text sent back to the model. */
  result: string;
  /** Sent back as an error result. */
  failed: boolean;
};

export type StreamEvents = {
  text(delta: string): void;
  /** Fires once per call, after it runs. */
  tool?(call: ToolCall): void;
};

export type Usage = {
  /** Every input token, cached ones included. */
  inputTokens: number;
  outputTokens: number;
  /** Read from the prompt cache; part of inputTokens. */
  cachedTokens?: number;
  /** Written to the prompt cache; part of inputTokens. */
  cacheWriteTokens?: number;
};

/** Published prices in US dollars per million tokens. */
export type Model = {
  id: string;
  inputPrice: number;
  outputPrice: number;
  /** What a token read from the cache costs, as a multiple of inputPrice. */
  cacheRead: number;
};

export type Provider = {
  name: "anthropic" | "openai";
  /** The first model is the default. */
  models: Model[];
  /**
   * Streams one reply. With tools, it runs the model's calls and asks again,
   * for at most MAX_ROUNDS requests; usage is summed over all of them.
   */
  stream(completion: Completion, events: StreamEvents): Promise<Usage>;
};

export type ProviderOptions = { apiKey?: string; fetch?: typeof fetch };

const MAX_RETRIES = 3;

/**
 * Model requests per turn. A reply that still asks for tools on the last one
 * ends the turn without running them, since nothing would read the results.
 */
export const MAX_ROUNDS = 8;

/** Runs every call at once and reports each as it finishes; keeps the order. */
function runCalls(
  tools: Tool[],
  calls: { name: string; input: unknown }[],
  events: StreamEvents,
): Promise<ToolCall[]> {
  return Promise.all(
    calls.map(async ({ name, input }) => {
      const call: ToolCall = {
        name,
        input,
        ...(await runTool(tools, name, input)),
      };
      events.tool?.(call);
      return call;
    }),
  );
}

/**
 * Passes text on, putting a blank line between the text of two rounds, so
 * "Let me check." and "It is 42." don't run together.
 */
function roundText(events: StreamEvents) {
  let last = "";
  let newRound = false;
  return {
    nextRound() {
      newRound = true;
    },
    write(delta: string) {
      if (!delta) return;
      if (newRound && last && !/\s$/.test(last)) events.text("\n\n");
      newRound = false;
      last = delta;
      events.text(delta);
    },
  };
}

/**
 * The input side of an Anthropic request's usage. The API counts cache writes
 * and reads apart from input_tokens; inputTokens here is all three, and the
 * two cache counts are kept beside it because they have their own prices.
 */
function anthropicInput(usage: {
  input_tokens: number | null;
  cache_creation_input_tokens?: number | null;
  cache_read_input_tokens?: number | null;
}) {
  const cachedTokens = usage.cache_read_input_tokens ?? 0;
  const cacheWriteTokens = usage.cache_creation_input_tokens ?? 0;
  return {
    inputTokens: (usage.input_tokens ?? 0) + cacheWriteTokens + cachedTokens,
    cachedTokens,
    cacheWriteTokens,
  };
}

/**
 * An OpenAI function tool. Strict mode needs every property required and no
 * extra properties, so a tool with an optional field is sent non-strict
 * rather than refused; runTool parses the input with the schema either way.
 */
export function openaiTool(tool: Tool): OpenAI.Responses.FunctionTool {
  const schema = inputSchema(tool);
  const properties = Object.keys(
    (schema.properties as Record<string, unknown> | undefined) ?? {},
  );
  const required = (schema.required as string[] | undefined) ?? [];
  const strict = properties.every((name) => required.includes(name));
  return {
    type: "function",
    name: tool.name,
    description: tool.description,
    // The input-mode schema leaves additionalProperties out.
    parameters: strict ? { ...schema, additionalProperties: false } : schema,
    strict,
  };
}

/** Creates the SDK client on first use, so a missing key fails at the request. */
function lazy<T>(create: () => T): () => T {
  let client: T | undefined;
  return () => (client ??= create());
}

// https://platform.claude.com/docs/en/about-claude/pricing (Haiku 5.5: prompts up to 100K tokens)
const ANTHROPIC_MODELS: Model[] = [
  { id: "claude-haiku-5-5", inputPrice: 0.1, outputPrice: 0.5, cacheRead: 0.1 },
  { id: "claude-sonnet-5-5", inputPrice: 2, outputPrice: 10, cacheRead: 0.05 },
  { id: "claude-opus-5-5", inputPrice: 4, outputPrice: 20, cacheRead: 0.05 },
];

// https://developers.openai.com/api/docs/pricing (standard tier; gpt-5.4 under 272K context).
// The course gives no cache price for these, so a cached token costs the full
// input price: an overstatement, never an understatement.
const OPENAI_MODELS: Model[] = [
  { id: "gpt-5.4-mini", inputPrice: 0.75, outputPrice: 4.5, cacheRead: 1 },
  { id: "gpt-5.4-nano", inputPrice: 0.2, outputPrice: 1.25, cacheRead: 1 },
  { id: "gpt-5.4", inputPrice: 2.5, outputPrice: 15, cacheRead: 1 },
];

/** The model behind each size of a route such as "anthropic/small" (routing.ts). */
export const SIZED_MODELS: Record<
  Provider["name"],
  Record<"small" | "large", string>
> = {
  anthropic: { small: "claude-haiku-5-5", large: "claude-sonnet-5-5" },
  openai: { small: "gpt-5.4-nano", large: "gpt-5.4" },
};

/** A listed model with its prices, from either provider; undefined if unlisted. */
export function priceOf(modelId: string): Model | undefined {
  return [...ANTHROPIC_MODELS, ...OPENAI_MODELS].find((m) => m.id === modelId);
}

/** What a token written to the cache costs, as a multiple of the input price. */
const CACHE_WRITE = 1.25;

/** Dollars for these tokens at this model's prices. */
export function dollarsFor(price: Model, usage: Usage): number {
  const { inputTokens, outputTokens } = usage;
  const { cachedTokens = 0, cacheWriteTokens = 0 } = usage;
  const input =
    inputTokens -
    cachedTokens -
    cacheWriteTokens +
    cachedTokens * price.cacheRead +
    cacheWriteTokens * CACHE_WRITE;
  return (
    (input * price.inputPrice + outputTokens * price.outputPrice) / 1_000_000
  );
}

/** Dollars for these tokens at the model's listed price; 0 when it has none. */
export function costOf(modelId: string, usage: Usage): number {
  const price = priceOf(modelId);
  return price ? dollarsFor(price, usage) : 0;
}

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
    async stream(completion, events) {
      const tools = completion.tools ?? [];
      const messages: Anthropic.MessageParam[] = [...completion.messages];
      const total = {
        inputTokens: 0,
        outputTokens: 0,
        cachedTokens: 0,
        cacheWriteTokens: 0,
      };
      const toolParams: Anthropic.Tool[] = tools.map((t) => ({
        name: t.name,
        description: t.description,
        input_schema: inputSchema(t) as Anthropic.Tool.InputSchema,
      }));
      const text = roundText(events);

      for (let round = 1; ; round++) {
        text.nextRound();
        const stream = client().messages.stream({
          // Caches the prompt up to the last block, so each later round of
          // the loop reads the system prompt, tools and history from cache.
          cache_control: { type: "ephemeral" },
          model: completion.model,
          system: completion.system,
          messages,
          max_tokens: completion.maxTokens,
          ...(completion.temperature !== undefined && {
            temperature: completion.temperature,
          }),
          ...(completion.effort && {
            output_config: { effort: completion.effort },
          }),
          ...(toolParams.length > 0 && { tools: toolParams }),
        });

        let input = anthropicInput({ input_tokens: 0 });
        let outputTokens = 0;
        let started: Anthropic.Usage | undefined;
        for await (const event of stream) {
          if (event.type === "message_start") {
            started = event.message.usage;
            input = anthropicInput(started);
          } else if (event.type === "message_delta") {
            // The final event's counts win; message_start's input is the fallback.
            // A count the delta leaves out keeps message_start's value.
            const u = event.usage;
            input = anthropicInput({
              input_tokens: u.input_tokens ?? started?.input_tokens ?? 0,
              cache_creation_input_tokens:
                u.cache_creation_input_tokens ??
                started?.cache_creation_input_tokens,
              cache_read_input_tokens:
                u.cache_read_input_tokens ?? started?.cache_read_input_tokens,
            });
            outputTokens = u.output_tokens;
          } else if (
            event.type === "content_block_delta" &&
            event.delta.type === "text_delta"
          ) {
            text.write(event.delta.text);
          }
        }
        total.inputTokens += input.inputTokens;
        total.outputTokens += outputTokens;
        total.cachedTokens += input.cachedTokens;
        total.cacheWriteTokens += input.cacheWriteTokens;

        // Only a finished tool_use stop runs anything: a max_tokens stop may
        // have cut a call's input short.
        const message = await stream.finalMessage();
        if (message.stop_reason !== "tool_use" || round === MAX_ROUNDS) {
          return total;
        }
        const uses = message.content.filter((b) => b.type === "tool_use");
        const calls = await runCalls(tools, uses, events);
        messages.push(
          { role: "assistant", content: message.content },
          {
            role: "user",
            // Every result in one message, in the order of the calls.
            content: uses.map((use, i) => ({
              type: "tool_result" as const,
              tool_use_id: use.id,
              content: calls[i].result,
              ...(calls[i].failed && { is_error: true }),
            })),
          },
        );
      }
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
    async stream(completion, events) {
      const tools = completion.tools ?? [];
      const input: OpenAI.Responses.ResponseInputItem[] = [
        ...completion.messages,
      ];
      const total = { inputTokens: 0, outputTokens: 0, cachedTokens: 0 };
      const toolParams: OpenAI.Responses.FunctionTool[] = tools.map(openaiTool);
      const text = roundText(events);

      for (let round = 1; ; round++) {
        text.nextRound();
        const response = await respond(input);
        total.inputTokens += response.usage?.input_tokens ?? 0;
        total.outputTokens += response.usage?.output_tokens ?? 0;
        total.cachedTokens +=
          response.usage?.input_tokens_details?.cached_tokens ?? 0;

        // An incomplete response may hold a call with cut-off arguments.
        if (response.status !== "completed" || round === MAX_ROUNDS) {
          return total;
        }
        const functionCalls = response.output.filter(
          (item) => item.type === "function_call",
        );
        if (functionCalls.length === 0) return total;

        const calls = await runCalls(
          tools,
          functionCalls.map((c) => ({
            name: c.name,
            input: parseJson(c.arguments),
          })),
          events,
        );
        // The whole output goes back, reasoning items included: a reasoning
        // model needs them to carry on after the results.
        input.push(
          ...(response.output as OpenAI.Responses.ResponseInputItem[]),
          ...functionCalls.map((c, i) => ({
            type: "function_call_output" as const,
            call_id: c.call_id,
            output: calls[i].result,
          })),
        );
      }

      /** One streamed request; returns the final response. */
      async function respond(
        input: OpenAI.Responses.ResponseInputItem[],
      ): Promise<OpenAI.Responses.Response> {
        const stream = await client().responses.create({
          model: completion.model,
          instructions: completion.system,
          input,
          max_output_tokens: completion.maxTokens,
          stream: true,
          ...(completion.temperature !== undefined && {
            temperature: completion.temperature,
          }),
          ...(completion.effort && {
            reasoning: { effort: completion.effort },
          }),
          ...(toolParams.length > 0 && { tools: toolParams }),
        });

        for await (const event of stream) {
          switch (event.type) {
            case "response.output_text.delta":
              text.write(event.delta);
              break;
            case "response.completed":
            case "response.incomplete":
              return event.response;
            case "response.failed":
              throw new Error(
                event.response.error?.message ?? "OpenAI response failed",
              );
            case "error":
              throw new Error(event.message);
          }
        }
        throw new Error("OpenAI stream ended without a final response");
      }
    },
  };
}

/** The model's arguments as JSON, or the raw text so the schema rejects it. */
function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

/** The model with the lowest input and output prices added together. */
export function cheapest(models: Model[]): Model {
  const price = (model: Model) => model.inputPrice + model.outputPrice;
  return models.reduce((best, model) =>
    price(model) < price(best) ? model : best,
  );
}
