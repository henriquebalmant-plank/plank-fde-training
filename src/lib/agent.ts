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

import type { ToolCall, Usage } from "./providers";
import { runTool, type Tool } from "./tools";

/** `steps` counts model calls. Only `steps` is enforced so far (WB-56). */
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
  /** Offered with the others; a successful run of it ends the agent. */
  done: Tool;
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
};

/**
 * Works on `task` until the `done` tool succeeds, the model answers in text,
 * or a limit is reached. A failed tool call goes back to the model as an error
 * it can recover from; a failed model call throws.
 */
export async function runAgent(options: AgentOptions): Promise<AgentResult> {
  const { model, system, task, done, on } = options;
  const limits = { ...DEFAULT_LIMITS, ...options.limits };
  const tools = [...options.tools, done];
  const toolSet = declare(tools);
  const messages: ModelMessage[] = [{ role: "user", content: task }];

  for (let step = 1; step <= limits.steps; step++) {
    const reply = await generateText({
      model,
      instructions: system,
      messages,
      tools: toolSet,
    });
    on?.spend?.(model.modelId, {
      inputTokens: reply.usage.inputTokens ?? 0,
      outputTokens: reply.usage.outputTokens ?? 0,
    });
    if (reply.toolCalls.length === 0) {
      return { stopped: "answered", text: reply.text, steps: step };
    }
    if (reply.text.trim()) on?.thought?.(reply.text);

    // One at a time, in order: a later call may rely on an earlier one.
    const results: ToolResultPart[] = [];
    let answer: string | undefined;
    for (const { toolCallId, toolName, input } of reply.toolCalls) {
      const { result, failed } =
        reply.finishReason === "length"
          ? { result: CUT_OFF, failed: true }
          : await runTool(tools, toolName, input);
      on?.tool?.({ name: toolName, input, result, failed });
      results.push({
        type: "tool-result",
        toolCallId,
        toolName,
        output: { type: failed ? "error-text" : "text", value: result },
      });
      if (toolName === done.name && !failed) answer = result;
    }
    if (answer !== undefined) {
      return { stopped: "answered", text: answer, steps: step };
    }

    messages.push(
      // Not the SDK's tool message: it already answers the calls the SDK found
      // invalid, and `results` answers every call.
      ...reply.response.messages.filter((m) => m.role === "assistant"),
      { role: "tool", content: results },
    );
  }
  return { stopped: "steps", steps: limits.steps };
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
