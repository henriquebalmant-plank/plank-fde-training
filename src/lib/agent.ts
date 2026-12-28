// The agent loop: ask the model, run the tools it calls, hand back the
// results, ask again. It imports neither `server-only` nor `@/lib/config`,
// because the terminal chat (cli/chat.ts) loads it outside Next.js.
import {
  generateText,
  tool as sdkTool,
  type LanguageModel,
  type ModelMessage,
  type ToolResultPart,
  type ToolSet,
} from "ai";

import { answeredBy } from "./fallback";
import { priceOf, type ToolCall, type Usage } from "./providers";
import type { Tool } from "./tool";
import { runTool } from "./tools";

/**
 * What one run may use; the first limit reached ends it.
 * - `steps`: model calls.
 * - `dollars`: checked between model calls, since a call's cost is known only
 *   once it returns. The last call can therefore go over.
 * - `ms`: cuts off the model call or tool call in progress.
 */
export type Limits = { steps: number; dollars: number; ms: number };
export const DEFAULT_LIMITS: Limits = { steps: 15, dollars: 0.5, ms: 120_000 };

/** Why the run ended: an answer, or the limit it reached. */
export type Stopped = "answered" | "steps" | "dollars" | "time";

export type AgentEvents = {
  /** Text the model wrote beside its tool calls, before they run. */
  thought?(text: string): void;
  /** Fires once per call, after it runs. */
  tool?(call: ToolCall): void;
  /** Fires after every model call. */
  spend?(model: string, usage: Usage): void;
};

export type AgentOptions = {
  model: Exclude<LanguageModel, string>;
  system: string;
  task: string;
  tools: Tool[];
  /**
   * Offered with the others; a successful run of it ends the agent. Without
   * one, the agent ends when it answers in text.
   */
  done?: Tool;
  limits?: Partial<Limits>;
  on?: AgentEvents;
};

export type AgentResult = {
  stopped: Stopped;
  /**
   * The done tool's result, or the model's answer when it answers in text.
   * Undefined when a limit cut the run off.
   */
  text?: string;
  /** Model calls made. */
  steps: number;
  /** What those calls cost. A tool's own spending isn't in it. */
  dollars: number;
};

/**
 * Works on `task` until the `done` tool, if any, succeeds, the model answers in text,
 * or a limit is reached. A failed tool call goes back to the model as an error
 * it can recover from; a failed model call throws. So does a model without a
 * listed price, before the first call: its dollar limit couldn't be kept.
 */
export async function runAgent(options: AgentOptions): Promise<AgentResult> {
  const { model, system, task, done, on } = options;
  const limits = { ...DEFAULT_LIMITS, ...options.limits };
  const price = priceOf(model.modelId);
  if (!price) {
    throw new Error(
      `No price is listed for ${model.modelId}, so its dollar limit can't be kept.`,
    );
  }
  const tools = done ? [...options.tools, done] : options.tools;
  const toolSet = declare(tools);
  const messages: ModelMessage[] = [{ role: "user", content: task }];
  let steps = 0;
  let spent = 0;
  const end = (stopped: Stopped, text?: string): AgentResult => ({
    stopped,
    text,
    steps,
    dollars: spent,
  });

  const deadline = startDeadline(limits.ms);
  try {
    while (true) {
      if (steps >= limits.steps) return end("steps");
      if (spent >= limits.dollars) return end("dollars");
      if (deadline.passed()) return end("time");

      steps++;
      const reply = await deadline.race(
        generateText({
          model,
          instructions: system,
          messages,
          tools: toolSet,
          abortSignal: deadline.signal,
        }),
      );
      if (reply === LATE) return end("time");

      const usage: Usage = {
        inputTokens: reply.usage.inputTokens ?? 0,
        outputTokens: reply.usage.outputTokens ?? 0,
      };
      const id = answeredBy(reply.response.modelId, model.modelId);
      const { inputPrice, outputPrice } = priceOf(id) ?? price;
      spent +=
        (usage.inputTokens * inputPrice + usage.outputTokens * outputPrice) /
        1_000_000;
      on?.spend?.(id, usage);
      if (reply.toolCalls.length === 0) {
        return end("answered", reply.text);
      }
      if (reply.text.trim()) on?.thought?.(reply.text);

      // One at a time, in order: a later call may rely on an earlier one.
      const results: ToolResultPart[] = [];
      let answer: string | undefined;
      let late = false;
      for (const { toolCallId, toolName, input } of reply.toolCalls) {
        const outcome = deadline.passed()
          ? LATE
          : reply.finishReason === "length"
            ? { result: CUT_OFF, failed: true }
            : await deadline.race(runTool(tools, toolName, input));
        if (outcome === LATE) {
          late = true;
          break;
        }
        const { result, failed } = outcome;
        on?.tool?.({ name: toolName, input, result, failed });
        results.push({
          type: "tool-result",
          toolCallId,
          toolName,
          output: { type: failed ? "error-text" : "text", value: result },
        });
        if (toolName === done?.name && !failed) answer = result;
      }
      // Checked before `late`: an answer already given is kept.
      if (answer !== undefined) {
        return end("answered", answer);
      }
      if (late) return end("time");

      messages.push(
        // Not the SDK's tool message: it already answers the calls the SDK
        // found invalid, and `results` answers every call.
        ...reply.response.messages.filter((m) => m.role === "assistant"),
        { role: "tool", content: results },
      );
    }
  } finally {
    deadline.clear();
  }
}

/** What a race returns when the deadline comes first. */
const LATE = Symbol("late");

/** The longest delay setTimeout takes; a longer one fires at once. */
const MAX_DELAY_MS = 2 ** 31 - 1;

/** One deadline for the whole run. Call clear() when the run ends. */
function startDeadline(ms: number) {
  const end = performance.now() + ms;
  const controller = new AbortController();
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<typeof LATE>((resolve) => {
    timer = setTimeout(
      () => {
        // Resolve before aborting, so a race ends as LATE rather than with the
        // error the abort causes.
        resolve(LATE);
        controller.abort();
      },
      Math.min(ms, MAX_DELAY_MS),
    );
  });
  return {
    signal: controller.signal,
    /** Reads the clock: the timer can't fire while synchronous code runs. */
    passed: () => controller.signal.aborted || performance.now() >= end,
    /**
     * Stops waiting at the deadline. A tool takes no signal, so one that loses
     * keeps running and its outcome is ignored, a rejection included.
     */
    race: <T>(work: Promise<T>) => Promise.race([work, late]),
    clear: () => clearTimeout(timer),
  };
}

/** A reply that hit the output limit may hold a call with cut-off input. */
const CUT_OFF =
  "Not run: your reply reached the output limit, so this call may be incomplete. Send it again, shorter.";

/** The tools without `execute`, so generateText returns the calls unrun. */
function declare(tools: Tool[]): ToolSet {
  return Object.fromEntries(
    tools.map(({ name, description, input }) => [
      name,
      sdkTool({ description, inputSchema: input }),
    ]),
  );
}
