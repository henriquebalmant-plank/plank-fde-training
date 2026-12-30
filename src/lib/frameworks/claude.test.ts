import type { Options, SDKMessage } from "@anthropic-ai/claude-agent-sdk";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { describe, expect, test, vi } from "vitest";

import { withActor } from "../actor";
import { query as db } from "../db";
import type { Run } from "../explainer";
import { costOf } from "../providers";
import { runClaude as runClaudeUnwrapped } from "./claude";
import { INSTRUCTIONS, MAX_STEPS, MODEL } from "./researcher";

/** As someone who may use every tool of the run. */
const runClaude = (...args: Parameters<typeof runClaudeUnwrapped>) =>
  withActor({ role: "viewer" }, () => runClaudeUnwrapped(...args));

const question = "How long does a refund take?";
const finding = { fact: "Up to $200 needs no approval", source: "Refunds" };
const report = "Refunds up to $200 need no approval [Refunds].";

type Call = [name: string, input: Record<string, unknown>];
const calls: Call[] = [
  ["save_finding", finding],
  ["write_report", { report }],
];

const tokens = (
  inputTokens: number,
  cacheCreationInputTokens: number,
  cacheReadInputTokens: number,
  outputTokens: number,
) => ({
  inputTokens,
  cacheCreationInputTokens,
  cacheReadInputTokens,
  outputTokens,
});

const success = {
  type: "result",
  subtype: "success",
  is_error: false,
  result: "Done.",
  modelUsage: { [MODEL]: tokens(100, 2_000, 30_000, 500) },
};

async function connect(options: Options | undefined) {
  const server = options?.mcpServers?.research;
  if (!server || !("instance" in server)) throw new Error("No server");
  const [ours, theirs] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "test", version: "1.0.0" });
  await server.instance.connect(theirs);
  await client.connect(ours);
  return client;
}

/**
 * A run that makes these calls as the SDK would, the hook first and then the
 * tool on our MCP server, and ends with this result.
 */
function scripted(calls: Call[], result?: object) {
  const outputs: unknown[] = [];
  const run = vi.fn<Run>(async function* ({ options }) {
    const client = await connect(options);
    for (const [name, input] of calls) {
      for (const { hooks } of options?.hooks?.PreToolUse ?? []) {
        for (const hook of hooks) {
          await hook(
            {
              hook_event_name: "PreToolUse",
              session_id: "session",
              transcript_path: "",
              cwd: "",
              tool_use_id: "call-1",
              tool_name: `mcp__research__${name}`,
              tool_input: input,
            },
            "call-1",
            { signal: new AbortController().signal },
          );
        }
      }
      outputs.push(await client.callTool({ name, arguments: input }));
    }
    // Only the fields runClaude() reads.
    if (result) yield result as SDKMessage;
  });
  return { run, outputs };
}

const options = { apiKey: "test-key", knowledge: { db } };

describe("runClaude", () => {
  test("offers only the 4 tools, within the limits", async () => {
    const { run } = scripted(calls, success);
    await runClaude(question, options, run);

    const [{ prompt, options: sent }] = run.mock.calls[0];
    expect(prompt).toBe(question);
    expect(sent).toMatchObject({
      systemPrompt: INSTRUCTIONS,
      model: MODEL,
      tools: [],
      allowedTools: [
        "mcp__research__web_search",
        "mcp__research__read_url",
        "mcp__research__save_finding",
        "mcp__research__write_report",
      ],
      permissionMode: "dontAsk",
      maxTurns: MAX_STEPS,
      settingSources: [],
      strictMcpConfig: true,
      persistSession: false,
    });
  });

  test("gives the run the API key and nothing else from the environment", async () => {
    const { run } = scripted(calls, success);
    await runClaude(question, options, run);
    expect(run.mock.calls[0][0].options?.env).toEqual({
      ANTHROPIC_API_KEY: "test-key",
    });
  });

  test.each([undefined, ""])(
    "refuses to start with the key %j",
    async (apiKey) => {
      const { run } = scripted(calls, success);
      await expect(
        runClaude(question, { ...options, apiKey }, run),
      ).rejects.toThrow("needs an Anthropic API key");
      expect(run).not.toHaveBeenCalled();
    },
  );

  test("returns the report and findings, and counts and logs every call", async () => {
    const onTool = vi.fn();
    const { run } = scripted(calls, success);
    const result = await runClaude(question, { ...options, onTool }, run);

    expect(result).toMatchObject({ report, findings: [finding], toolCalls: 2 });
    expect(result.ms).toBeGreaterThanOrEqual(0);
    expect(onTool.mock.calls).toEqual(calls);
  });

  test("asks once for a missing report, and lets a finished run stop", async () => {
    const stop = async (made: Call[]) => {
      const answers: unknown[] = [];
      const { run } = scripted(made);
      const stopping: Run = async function* (params) {
        yield* run(params);
        const hook = params.options!.hooks!.Stop![0].hooks[0];
        for (const stop_hook_active of [false, true]) {
          answers.push(
            await hook(
              {
                hook_event_name: "Stop",
                session_id: "session",
                transcript_path: "",
                cwd: "",
                stop_hook_active,
              },
              undefined,
              { signal: new AbortController().signal },
            ),
          );
        }
        yield success as unknown as SDKMessage;
      };
      const result = runClaude(question, options, stopping);
      await result.catch(() => {});
      return { answers, result };
    };

    const missing = await stop(calls.slice(0, 1));
    expect(missing.answers).toEqual([
      { decision: "block", reason: expect.stringContaining("write_report") },
      {},
    ]);
    await expect(missing.result).rejects.toThrow("without a report");

    const finished = await stop(calls);
    expect(finished.answers).toEqual([{}, {}]);
    expect(await finished.result).toMatchObject({ report, toolCalls: 2 });
  });

  test("starts each run's count and notebook from nothing", async () => {
    const { run } = scripted(calls, success);
    await runClaude(question, options, run);
    expect(await runClaude(question, options, run)).toMatchObject({
      findings: [finding],
      toolCalls: 2,
    });
  });

  test("sends a tool's failure back as an error the agent can read", async () => {
    const { run, outputs } = scripted(
      [["read_url", { url: "knowledge://policies/nope" }], ...calls],
      success,
    );
    const { toolCalls } = await runClaude(question, options, run);
    expect(toolCalls).toBe(3);
    expect(outputs[0]).toMatchObject({
      isError: true,
      content: [
        { type: "text", text: expect.stringContaining("read_url failed") },
      ],
    });
    expect(outputs[1]).toMatchObject({ isError: false });
  });

  test("counts cached tokens as input, over every model entry, and prices them", async () => {
    const { run } = scripted(calls, {
      ...success,
      modelUsage: {
        [MODEL]: tokens(100, 2_000, 30_000, 500),
        [`${MODEL}-20261001`]: tokens(10, 0, 0, 5),
      },
    });
    const { usage, dollars } = await runClaude(question, options, run);
    expect(usage).toEqual({
      inputTokens: 32_110,
      outputTokens: 505,
      cachedTokens: 30_000,
      cacheWriteTokens: 2_000,
    });
    expect(dollars).toBe(costOf(MODEL, usage));
    // 110 plain at $0.10, 2,000 written at $0.125, 30,000 read at $0.01 and
    // 505 out at $0.50, per million.
    expect(dollars).toBeCloseTo(0.0008135, 10);
  });

  test.each([
    [
      calls,
      {
        type: "result",
        subtype: "error_max_turns",
        is_error: true,
        errors: ["Reached maximum number of turns (20)"],
      },
      "error_max_turns): Reached maximum number of turns (20)",
    ],
    [
      calls,
      { ...success, is_error: true, result: "Invalid API key" },
      "The run failed: Invalid API key",
    ],
    [calls.slice(0, 1), success, "without a report"],
    [calls, undefined, "without a result"],
  ])("throws when the run fails: %#", async (made, result, message) => {
    const { run } = scripted(made, result);
    await expect(runClaude(question, options, run)).rejects.toThrow(message);
  });
});
