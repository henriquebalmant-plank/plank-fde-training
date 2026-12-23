// A chat conversation and its cost. It imports neither `server-only` nor
// `@/lib/config`, because the terminal chat (cli/chat.ts) runs it outside
// Next.js.
import {
  dollarsFor,
  type Effort,
  type Message,
  type Model,
  type Provider,
  type StreamEvents,
  type Usage,
} from "./providers";
import type { Tool } from "./tool";
import type { Query } from "./tools";
import { errorLabel, recordTrace } from "./tracing";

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
  /** Where each model call is traced; without it, none is. */
  db?: Query;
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
  private readonly db?: Query;
  /** The traces being stored. */
  private readonly pending = new Set<Promise<void>>();

  constructor(options: SessionOptions) {
    this.provider = options.provider;
    this.model = options.model ?? defaultModel(options.provider);
    this.system = options.system;
    this.maxTokens = options.maxTokens;
    this.temperature = options.temperature;
    this.effort = options.effort;
    this.tools = options.tools;
    this.db = options.db;
  }

  /**
   * Streams one reply to `text` and stores both messages. If the provider
   * throws, the error propagates and the history is left as it was. Tool
   * calls go to `events.tool`; the history keeps only the text of the reply.
   * The turn is one trace, tool calls included.
   */
  async send(text: string, events: StreamEvents): Promise<string> {
    const messages: Message[] = [
      ...this.history,
      { role: "user", content: text },
    ];
    const { provider, model } = this;
    let reply = "";
    const began = performance.now();
    const elapsed = () => performance.now() - began;
    const answer = provider.stream(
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
    const usage = await answer.catch((error: unknown) => {
      const none = { inputTokens: 0, outputTokens: 0 };
      this.trace(turnOf(provider, model, none), elapsed(), error);
      throw error;
    });
    this.history.push(messages[messages.length - 1], {
      role: "assistant",
      content: reply,
    });
    this.count(turnOf(provider, model, usage), elapsed());
    return reply;
  }

  /**
   * Counts a model call made outside send(), such as a step of /research, in
   * cost(), and traces it, untimed. It changes no history.
   */
  record(model: string, usage: Usage): void {
    this.count(turnOf(this.provider, model, usage), null);
  }

  /** Waits for the traces still being stored. Call it before exiting. */
  async traced(): Promise<void> {
    await Promise.all(this.pending);
  }

  private count(turn: Turn, ms: number | null): void {
    this.turns.push(turn);
    this.trace(turn, ms);
  }

  /** Stores the trace in the background: the chat never waits for it. */
  private trace(turn: Turn, ms: number | null, error?: unknown): void {
    if (!this.db) return;
    const { model, usage, price } = turn;
    const stored = recordTrace(this.db, {
      tenant: "terminal",
      name: "chat",
      model,
      input: usage.inputTokens,
      output: usage.outputTokens,
      cached: usage.cachedTokens ?? 0,
      dollars: price ? dollarsFor(price, usage) : 0,
      ms,
      ok: error === undefined,
      error: error === undefined ? null : errorLabel(error),
    }).finally(() => this.pending.delete(stored));
    this.pending.add(stored);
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
        cost.dollars += dollarsFor(price, usage);
      } else {
        const name = `${provider}/${model}`;
        if (!cost.unpriced.includes(name)) cost.unpriced.push(name);
      }
    }
    return cost;
  }
}

function turnOf(provider: Provider, model: string, usage: Usage): Turn {
  const price = provider.models.find((m) => m.id === model);
  return { provider: provider.name, model, usage, price };
}

function defaultModel(provider: Provider): string {
  const first = provider.models[0];
  if (!first) throw new Error(`${provider.name} lists no models`);
  return first.id;
}
