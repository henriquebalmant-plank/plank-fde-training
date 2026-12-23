// The research agent as a LangGraph.js graph. Nodes are functions over a typed
// state, and a checkpointer saves the state after each node, so a killed run
// continues from the last node that finished:
//
//   plan -> research -> write
//             ^  |
//             |  v
//            tools
//
// The terminal scripts load this file as plain Node, so it uses relative
// imports and reads no environment variables.
import { randomUUID } from "node:crypto";

import { ChatAnthropic } from "@langchain/anthropic";
import type { BaseChatModel } from "@langchain/core/language_models/chat_models";
import {
  AIMessage,
  HumanMessage,
  SystemMessage,
  ToolMessage,
  type BaseMessage,
} from "@langchain/core/messages";
import {
  Annotation,
  END,
  MemorySaver,
  START,
  StateGraph,
  messagesStateReducer,
  type BaseCheckpointSaver,
} from "@langchain/langgraph";
import { PostgresSaver } from "@langchain/langgraph-checkpoint-postgres";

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
import { Notebook, researchTools, type Finding } from "./tools";

/** Room for the model's thinking and a whole report in one reply. */
const MAX_TOKENS = 16_000;

/** The turns research may take: plan and write use the other two. */
const RESEARCH_TURNS = MAX_STEPS - 2;

/** Above the most nodes a run can visit; LangGraph's own default is 25. */
const RECURSION_LIMIT = 2 * MAX_STEPS + 5;

function addUsage(a: Usage, b: Usage): Usage {
  return {
    inputTokens: a.inputTokens + b.inputTokens,
    outputTokens: a.outputTokens + b.outputTokens,
    cachedTokens: (a.cachedTokens ?? 0) + (b.cachedTokens ?? 0),
    cacheWriteTokens: (a.cacheWriteTokens ?? 0) + (b.cacheWriteTokens ?? 0),
  };
}

function lastValue() {
  return Annotation<string>({
    reducer: (_old, next) => next,
    default: () => "",
  });
}

/** What the checkpointer saves. A field can't have the name of a node. */
const State = Annotation.Root({
  question: lastValue(),
  messages: Annotation<BaseMessage[]>({
    reducer: messagesStateReducer,
    default: () => [],
  }),
  findings: Annotation<Finding[]>({
    reducer: (saved, added) => [...saved, ...added],
    default: () => [],
  }),
  toolCalls: Annotation<number>({
    reducer: (total, added) => total + added,
    default: () => 0,
  }),
  usage: Annotation<Usage>({
    reducer: addUsage,
    default: () => ({ inputTokens: 0, outputTokens: 0 }),
  }),
  report: lastValue(),
});

type ResearchState = typeof State.State;

/** The graph over `model`, saving its state to `checkpointer`. */
export function researchGraph(
  options: RunOptions,
  model: BaseChatModel,
  checkpointer: BaseCheckpointSaver,
) {
  // Each node that runs tools gets a notebook of its own and returns what the
  // tools saved in it, because only the state outlives a killed process.
  const toolsFor = (notebook: Notebook) => researchTools(notebook, options);
  const isReport = ({ name }: Tool) => name === "write_report";
  const all = toolsFor(new Notebook());
  const researcher = bind(
    model,
    all.filter((tool) => !isReport(tool)),
  );
  const writer = bind(model, all.filter(isReport));

  async function plan({ question }: ResearchState) {
    const reply = await model.invoke([
      new SystemMessage(INSTRUCTIONS),
      new HumanMessage(
        `Question: ${question}\n\nDon't research or answer it yet. List the 2 to 4 things to look up, one short line each, and nothing else.`,
      ),
    ]);
    // The plan goes into the user's message: Haiku 5.5 refuses a conversation
    // that ends on the assistant's turn. The instructions end on write_report,
    // which research doesn't have, so the message says when to stop.
    return {
      messages: [
        new HumanMessage(
          `Question: ${question}\n\nPlan:\n${reply.text}\n\nFor now, only research and save findings. When they answer the question, reply "Done" without calling a tool. You write the report in the next step.`,
        ),
      ],
      usage: usageOf(reply),
    };
  }

  async function research({ messages }: ResearchState) {
    // Out of turns: the last message holds tool results, so the edge below
    // goes to write.
    if (messages.filter(AIMessage.isInstance).length >= RESEARCH_TURNS) {
      return {};
    }
    const reply = await researcher.invoke([
      new SystemMessage(INSTRUCTIONS),
      ...messages,
    ]);
    return { messages: [reply], usage: usageOf(reply) };
  }

  async function tools({ messages }: ResearchState) {
    const calls = callsIn(messages.at(-1));
    const notebook = new Notebook();
    const available = toolsFor(notebook).filter((tool) => !isReport(tool));
    const results = await Promise.all(
      calls.map(async ({ id, name, args }) => {
        options.onTool?.(name, args);
        const { result, failed } = await runTool(available, name, args);
        return new ToolMessage({
          tool_call_id: id ?? "",
          name,
          content: result,
          status: failed ? "error" : "success",
        });
      }),
    );
    return {
      messages: results,
      findings: notebook.findings,
      toolCalls: calls.length,
    };
  }

  async function write({ messages }: ResearchState) {
    const reply = await writer.invoke(
      [
        new SystemMessage(INSTRUCTIONS),
        ...withoutThinking(messages),
        new HumanMessage(
          "The research is over. Write the report now, from the findings you saved.",
        ),
      ],
      { tool_choice: "write_report" },
    );
    const call = callsIn(reply).find(({ name }) => name === "write_report");
    if (!call) {
      const reason = reply.response_metadata.stop_reason ?? "unknown";
      throw new Error(`The model wrote no report (stop reason: ${reason}).`);
    }
    options.onTool?.(call.name, call.args);
    const notebook = new Notebook();
    const { result, failed } = await runTool(
      toolsFor(notebook),
      call.name,
      call.args,
    );
    if (failed) throw new Error(result);
    return { report: notebook.report, toolCalls: 1, usage: usageOf(reply) };
  }

  return new StateGraph(State)
    .addNode("plan", plan)
    .addNode("research", research)
    .addNode("tools", tools)
    .addNode("write", write)
    .addEdge(START, "plan")
    .addEdge("plan", "research")
    .addConditionalEdges(
      "research",
      ({ messages }) => (callsIn(messages.at(-1)).length ? "tools" : "write"),
      ["tools", "write"],
    )
    .addEdge("tools", "research")
    .addEdge("write", END)
    .compile({ checkpointer });
}

/**
 * Researches the question. With a `threadId` that has saved state, continues
 * that run: its findings, tool calls and tokens count, and `ms` is the time of
 * this call only. Without a Postgres `databaseUrl`, state lives in memory.
 */
export async function runLangGraph(
  question: string,
  options: RunOptions & { databaseUrl?: string; threadId?: string },
  model: BaseChatModel = new ChatAnthropic({
    model: MODEL,
    apiKey: options.apiKey,
    maxTokens: MAX_TOKENS,
  }),
): Promise<RunResult> {
  const started = performance.now();
  const { databaseUrl, threadId = randomUUID() } = options;
  const postgres = /^postgres(ql)?:\/\//.test(databaseUrl ?? "")
    ? PostgresSaver.fromConnString(databaseUrl!, { schema: "langgraph" })
    : undefined;
  try {
    await postgres?.setup();
    const graph = researchGraph(options, model, postgres ?? new MemorySaver());
    const thread = { configurable: { thread_id: threadId } };
    const config = {
      ...thread,
      recursionLimit: RECURSION_LIMIT,
      // Save each node's state before the next one starts, so that a kill
      // never loses a node that finished.
      durability: "sync" as const,
    };

    const saved = await graph.getState(thread);
    const savedQuestion: string | undefined = saved.values.question;
    if (savedQuestion && savedQuestion !== question) {
      throw new Error(
        `Thread "${threadId}" holds another question: "${savedQuestion}".`,
      );
    }
    let state: ResearchState;
    if (!savedQuestion) state = await graph.invoke({ question }, config);
    else if (saved.next.length > 0) state = await graph.invoke(null, config);
    else state = saved.values as ResearchState; // It had already finished.

    const { report, findings, toolCalls, usage } = state;
    return {
      report,
      findings,
      toolCalls,
      usage,
      dollars: costOf(MODEL, usage),
      ms: Math.round(performance.now() - started),
    };
  } finally {
    await postgres?.end();
  }
}

function bind(model: BaseChatModel, tools: Tool[]) {
  if (!model.bindTools) throw new Error("The model can't call tools.");
  return model.bindTools(
    tools.map((tool) => ({
      name: tool.name,
      description: tool.description,
      input_schema: inputSchema(tool),
    })),
  );
}

function callsIn(message: BaseMessage | undefined) {
  return AIMessage.isInstance(message) ? (message.tool_calls ?? []) : [];
}

/**
 * The messages without the model's thinking. The API ties a thinking block to
 * the tools it was produced with and may refuse it when they change, as they
 * do for write. Leaving out every block is allowed.
 */
function withoutThinking(messages: BaseMessage[]): BaseMessage[] {
  return messages.flatMap((message) => {
    if (!AIMessage.isInstance(message) || !Array.isArray(message.content)) {
      return [message];
    }
    const content = message.content.filter(
      ({ type }) => type !== "thinking" && type !== "redacted_thinking",
    );
    // The API refuses a message with nothing in it.
    if (content.length === 0 && callsIn(message).length === 0) return [];
    return [
      new AIMessage({
        id: message.id,
        content,
        tool_calls: message.tool_calls,
      }),
    ];
  });
}

function usageOf({ usage_metadata: usage }: AIMessage): Usage {
  return {
    // LangChain's count includes the cached tokens, as Usage does.
    inputTokens: usage?.input_tokens ?? 0,
    outputTokens: usage?.output_tokens ?? 0,
    cachedTokens: usage?.input_token_details?.cache_read ?? 0,
    cacheWriteTokens: usage?.input_token_details?.cache_creation ?? 0,
  };
}
