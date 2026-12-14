// A chat conversation and its cost. It imports neither `server-only` nor
// `@/lib/config`, because the terminal chat (cli/chat.ts) runs it outside
// Next.js.
import type {
  Effort,
  Message,
  Model,
  Provider,
  StreamEvents,
  Usage,
} from "./providers";
import type { Tool } from "./tools";

/** One answered turn: who answered it and what it used. */
export type Turn = {
  provider: Provider["name"];
  model: string;
  usage: Usage;
  /** The answering model's published prices; absent when it has none. */
  price?: Model;
};

export type Cost = Usage & {
  /** Dollars for the priced turns only. */
  dollars: number;
  /** "provider/model" for every model that answered without a price. */
  unpriced: string[];
};

export type SessionOptions = {
  provider: Provider;
  /** Defaults to the provider's first model. */
  model?: string;
  system: string;
  maxTokens: number;
  temperature?: number;
  effort?: Effort;
  /** Tools the model may call on every turn. */
  tools?: Tool[];
};

export class Session {
  provider: Provider;
  model: string;
  system: string;
  maxTokens: number;
  temperature?: number;
  effort?: Effort;
  tools?: Tool[];
  readonly history: Message[] = [];
  readonly turns: Turn[] = [];

  constructor(options: SessionOptions) {
    this.provider = options.provider;
    this.model = options.model ?? defaultModel(options.provider);
    this.system = options.system;
    this.maxTokens = options.maxTokens;
    this.temperature = options.temperature;
    this.effort = options.effort;
    this.tools = options.tools;
  }

  /**
   * Streams one reply to `text` and stores both messages. If the provider
   * throws, the error propagates and the history is left as it was. Tool
   * calls go to `events.tool`; the history keeps only the text of the reply.
   */
  async send(text: string, events: StreamEvents): Promise<string> {
    const messages: Message[] = [
      ...this.history,
      { role: "user", content: text },
    ];
    const { provider, model } = this;
    let reply = "";
    const usage = await provider.stream(
      {
        model,
        system: this.system,
        messages,
        maxTokens: this.maxTokens,
        temperature: this.temperature,
        effort: this.effort,
        tools: this.tools,
      },
      {
        text(delta) {
          reply += delta;
          events.text(delta);
        },
        tool: (call) => events.tool?.(call),
      },
    );
    this.history.push(messages[messages.length - 1], {
      role: "assistant",
      content: reply,
    });
    this.record(model, usage, provider);
    return reply;
  }

  /**
   * Counts a model call made outside send(), such as a step of /research, in
   * cost(). It changes no history.
   */
  record(
    model: string,
    usage: Usage,
    provider: Provider = this.provider,
  ): void {
    this.turns.push({
      provider: provider.name,
      model,
      usage,
      price: provider.models.find((m) => m.id === model),
    });
  }

  /**
   * Switches provider and model for the next turns; the history stays. A model
   * id the provider doesn't list is used anyway and counted as unpriced.
   */
  use(provider: Provider, model?: string): void {
    this.provider = provider;
    this.model = model ?? defaultModel(provider);
  }

  /** Totals tokens and dollars, pricing each turn by the model that answered. */
  cost(): Cost {
    const cost: Cost = {
      inputTokens: 0,
      outputTokens: 0,
      dollars: 0,
      unpriced: [],
    };
    for (const { provider, model, usage, price } of this.turns) {
      cost.inputTokens += usage.inputTokens;
      cost.outputTokens += usage.outputTokens;
      if (price) {
        cost.dollars +=
          (usage.inputTokens * price.inputPrice +
            usage.outputTokens * price.outputPrice) /
          1_000_000;
      } else {
        const name = `${provider}/${model}`;
        if (!cost.unpriced.includes(name)) cost.unpriced.push(name);
      }
    }
    return cost;
  }
}

function defaultModel(provider: Provider): string {
  const first = provider.models[0];
  if (!first) throw new Error(`${provider.name} lists no models`);
  return first.id;
}
