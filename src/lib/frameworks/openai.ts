// The research agent on the OpenAI Agents SDK: a Researcher hands off to a
// Writer, and a guardrail refuses a question outside the research desk's
// remit. The terminal scripts load this file as plain Node, so it uses
// relative imports and reads no environment variables.
import { createAnthropic } from "@ai-sdk/anthropic";
import {
  Agent,
  Runner,
  handoff,
  tool as sdkTool,
  type Handoff,
  type InputGuardrail,
  type ModelSettings,
} from "@openai/agents";
import { aisdk } from "@openai/agents-extensions/ai-sdk";

import { costOf, type Usage } from "../providers";
import { inputSchema, type Tool } from "../tool";
import { runTool } from "../tools";
import {
  INSTRUCTIONS,
  MAX_STEPS,
  MODEL,
  type RunOptions,
  type RunResult,
} from "./researcher";
import { Notebook, researchTools } from "./tools";

/** The subjects the research desk answers questions about. */
export const remit = [
  "order",
  "shipping",
  "delivery",
  "refund",
  "return",
  "replacement",
  "warranty",
  "invoice",
  "payment",
  "discount",
  "quote",
  "purchase",
  "procurement",
  "vendor",
  "supplier",
  "customer",
  "trade account",
  "stock",
  "expense",
  "equipment",
];

/** Any subject as a whole word, singular or plural. */
const REMIT = new RegExp(
  `\\b(?:${remit.map((s) => (s.endsWith("y") ? `${s.slice(0, -1)}(?:y|ies)` : `${s}s?`)).join("|")})\\b`,
  "i",
);

const remitGuardrail: InputGuardrail = {
  name: "remit",
  // Beside the model, which is the default, it would trip after a paid call.
  runInParallel: false,
  async execute({ input }) {
    const question = typeof input === "string" ? input : JSON.stringify(input);
    return { tripwireTriggered: !REMIT.test(question), outputInfo: { remit } };
  },
};

const RESEARCHER = `${INSTRUCTIONS}

You are the Researcher, and you do steps 1 to 3 only. The Writer does step 4. When the findings answer every part of the question, call transfer_to_Writer. Never write the report yourself, not even as a message.`;

const WRITER = `${INSTRUCTIONS}

You are the Writer, and you do step 4 only. The Researcher has done steps 1 to 3, and its findings are in the conversation. Call write_report now, with a report based on them.`;

// Haiku signs each thinking block for the instructions and tools it had. The
// Writer has others, so the API refuses the Researcher's blocks. Everything
// else the Researcher read and wrote goes over.
const withoutThinking: NonNullable<Handoff["inputFilter"]> = (data) => ({
  ...data,
  preHandoffItems: data.preHandoffItems.filter(
    ({ type }) => type !== "reasoning_item",
  ),
  newItems: data.newItems.filter(({ type }) => type !== "reasoning_item"),
});

// The adapter calls the model without the AI SDK's own retries. Asking for a
// reply again changes nothing, so a rate limit or an overload is safe to retry.
const modelSettings: ModelSettings = {
  retry: {
    maxRetries: 3,
    policy: ({ providerAdvice }) => ({
      retry: providerAdvice?.suggested === true,
      approveUnsafeReplay: true,
    }),
  },
};

/**
 * Researches the question and returns the report. Throws
 * InputGuardrailTripwireTriggered, before any model call, when the question
 * names no subject in `remit`. Tests pass a scripted `model`.
 */
export async function runOpenAI(
  question: string,
  options: RunOptions,
  model: Parameters<typeof aisdk>[0] = createAnthropic({
    apiKey: options.apiKey,
  })(MODEL),
): Promise<RunResult> {
  const started = performance.now();
  const notebook = new Notebook();
  const tools = researchTools(notebook, options);
  let toolCalls = 0;

  const wrap = (shared: Tool) => {
    const { name, description } = shared;
    const schema = inputSchema(shared);
    return sdkTool({
      name,
      description,
      // Not strict: runTool checks the input, and tells the model what is wrong.
      strict: false,
      parameters: {
        type: "object",
        properties: schema.properties as Record<string, never>,
        required: schema.required as string[],
        additionalProperties: true,
      },
      async execute(args) {
        toolCalls++;
        options.onTool?.(name, args);
        return (await runTool(tools, name, args)).result;
      },
    });
  };

  const isReport = ({ name }: Tool) => name === "write_report";
  const settings = { model: aisdk(model), modelSettings };
  const writer = new Agent({
    ...settings,
    name: "Writer",
    instructions: WRITER,
    handoffDescription: "Writes the report from the saved findings.",
    tools: tools.filter(isReport).map(wrap),
  });
  const researcher = new Agent({
    ...settings,
    name: "Researcher",
    instructions: RESEARCHER,
    tools: tools.filter((t) => !isReport(t)).map(wrap),
    handoffs: [handoff(writer, { inputFilter: withoutThinking })],
    inputGuardrails: [remitGuardrail],
  });

  // Tracing sends to OpenAI's backend, which needs an OpenAI key.
  const runner = new Runner({
    tracingDisabled: true,
    // Each agent reads about the other's tools; a call to one is a mistake to
    // correct, not a reason to end the run.
    toolNotFoundBehavior: "return_error_to_model",
  });
  const { state, lastAgent } = await runner.run(researcher, question, {
    maxTurns: MAX_STEPS,
  });
  if (notebook.report === undefined) {
    throw new Error(`${lastAgent?.name} ended the run without a report.`);
  }

  // Both agents' requests; the details have one entry per request.
  const sum = (key: string) =>
    state.usage.inputTokensDetails.reduce((n, d) => n + Number(d[key] ?? 0), 0);
  const usage: Usage = {
    inputTokens: state.usage.inputTokens,
    outputTokens: state.usage.outputTokens,
    cachedTokens: sum("cached_tokens"),
    cacheWriteTokens: sum("cache_write_tokens"),
  };
  return {
    report: notebook.report,
    findings: notebook.findings,
    toolCalls,
    usage,
    dollars: costOf(MODEL, usage),
    ms: performance.now() - started,
  };
}
