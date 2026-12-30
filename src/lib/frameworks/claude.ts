// The research agent on the Claude Agent SDK. The SDK owns the loop and the
// context; this file gives it the 4 tools as an in-process MCP server, a turn
// limit, a hook that sees every call and one that asks for a missing report.
import {
  createSdkMcpServer,
  query,
  type HookCallback,
  type ModelUsage,
} from "@anthropic-ai/claude-agent-sdk";

import { finalText, serve, type Run } from "../explainer";
import { costOf, type Usage } from "../providers";
import {
  INSTRUCTIONS,
  MAX_STEPS,
  MODEL,
  type RunOptions,
  type RunResult,
} from "./researcher";
import { Notebook, researchTools } from "./tools";

const SERVER = "research";
/** The SDK names a server's tools mcp__<server>__<tool>. */
const PREFIX = `mcp__${SERVER}__`;

/**
 * Researches one question. Throws when the run fails, hits the turn limit or
 * ends without a report. `run` is scripted in tests.
 */
export async function runClaude(
  question: string,
  options: RunOptions,
  run: Run = query,
): Promise<RunResult> {
  const { apiKey, onTool } = options;
  // Without a key the SDK would use this machine's Claude Code sign-in.
  if (!apiKey) throw new Error("runClaude needs an Anthropic API key");

  const start = Date.now();
  const notebook = new Notebook();
  const tools = researchTools(notebook, options);

  let toolCalls = 0;
  const logCall: HookCallback = async (input) => {
    if (input.hook_event_name !== "PreToolUse") return {};
    toolCalls += 1;
    onTool?.(input.tool_name.replace(PREFIX, ""), input.tool_input);
    return {};
  };

  // Haiku can stop without calling write_report: 1 of the first 2 live runs
  // did. This asks for the call, once; a second stop goes through.
  let asked = false;
  const askForReport: HookCallback = async () => {
    if (notebook.report || asked) return {};
    asked = true;
    return {
      decision: "block",
      reason:
        "You haven't called write_report. Call it now with the whole report, citing its sources. Then stop.",
    };
  };

  const messages = run({
    prompt: question,
    options: {
      systemPrompt: INSTRUCTIONS,
      model: MODEL,
      mcpServers: {
        // alwaysLoad puts the schemas in the prompt; otherwise the agent
        // would first have to find the tools with tool search.
        [SERVER]: createSdkMcpServer({
          name: SERVER,
          alwaysLoad: true,
          tools: tools.map((tool) => serve(tool)),
        }),
      },
      hooks: {
        PreToolUse: [{ hooks: [logCall] }],
        Stop: [{ hooks: [askForReport] }],
      },
      // No built-in tools, and whatever isn't in allowedTools is denied.
      tools: [],
      allowedTools: tools.map(({ name }) => PREFIX + name),
      permissionMode: "dontAsk",
      maxTurns: MAX_STEPS,
      // Keep this repo's CLAUDE.md, hooks and MCP servers out of the run.
      settingSources: [],
      strictMcpConfig: true,
      persistSession: false,
      // `env` replaces the whole environment, so the key is the only
      // credential the run gets from it.
      env: { ANTHROPIC_API_KEY: apiKey },
    },
  });

  for await (const message of messages) {
    if (message.type !== "result") continue;
    finalText(message); // Throws when the run failed.
    if (!notebook.report) throw new Error("The run ended without a report");
    const usage = usageOf(message.modelUsage);
    return {
      report: notebook.report,
      findings: notebook.findings,
      toolCalls,
      usage,
      dollars: costOf(MODEL, usage),
      ms: Date.now() - start,
    };
  }
  throw new Error("The run ended without a result");
}

/**
 * The tokens of every request in the run. The result's `usage` leaves out
 * requests outside the main loop, such as compaction; `modelUsage` has them.
 * The SDK counts cache writes and reads apart from inputTokens; ours is all 3.
 */
function usageOf(models: Record<string, ModelUsage>) {
  const total = {
    inputTokens: 0,
    outputTokens: 0,
    cachedTokens: 0,
    cacheWriteTokens: 0,
  } satisfies Usage;
  for (const model of Object.values(models)) {
    const { cacheReadInputTokens, cacheCreationInputTokens } = model;
    total.inputTokens +=
      model.inputTokens + cacheReadInputTokens + cacheCreationInputTokens;
    total.outputTokens += model.outputTokens;
    total.cachedTokens += cacheReadInputTokens;
    total.cacheWriteTokens += cacheCreationInputTokens;
  }
  return total;
}
