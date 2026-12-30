import type {
  HookCallback,
  PostToolUseHookInput,
  PreToolUseHookInput,
  SDKMessage,
} from "@anthropic-ai/claude-agent-sdk";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { describe, expect, test, vi } from "vitest";

import { withActor } from "./actor";
import { query as db } from "./db";
import {
  agents,
  explain,
  foreground,
  guardrail,
  KNOWLEDGE_TOOLS,
  knowledgeServer,
  serve,
  record,
  type Run,
  type TraceStep,
} from "./explainer";
import { knowledgeTools } from "./knowledge-tools";
import type { Role } from "./roles";

const base = {
  session_id: "session",
  transcript_path: "",
  cwd: "",
  tool_use_id: "call-1",
};

function before(
  tool_input: unknown,
  extra: Partial<PreToolUseHookInput> = {},
): PreToolUseHookInput {
  return {
    ...base,
    hook_event_name: "PreToolUse",
    tool_name: "Agent",
    tool_input,
    ...extra,
  };
}

function after(
  tool_input: unknown,
  tool_response: unknown,
  extra: Partial<PostToolUseHookInput> = {},
): PostToolUseHookInput {
  return {
    ...base,
    hook_event_name: "PostToolUse",
    tool_name: "Agent",
    tool_input,
    tool_response,
    ...extra,
  };
}

const run = (hook: HookCallback, input: Parameters<HookCallback>[0]) =>
  hook(input, "call-1", { signal: new AbortController().signal });

/** The guardrail's answer to one agent's finished call. */
const check = (agent: string, ...texts: string[]) =>
  run(
    guardrail,
    after(
      { subagent_type: agent, prompt: "Go" },
      {
        status: "completed",
        content: texts.map((text) => ({ type: "text", text })),
      },
    ),
  );

describe("knowledgeServer", () => {
  async function connect() {
    const server = knowledgeServer({ db });
    const [ours, theirs] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: "test", version: "1.0.0" });
    await server.instance.connect(theirs);
    await client.connect(ours);
    return { client, name: server.name };
  }

  test("serves the four tools the researcher may use, with their inputs", async () => {
    const { client, name } = await connect();
    const { tools } = await client.listTools();
    expect(tools.map((tool) => `mcp__${name}__${tool.name}`)).toEqual(
      KNOWLEDGE_TOOLS,
    );
    expect(
      tools.map((tool) => Object.keys(tool.inputSchema.properties ?? {})),
    ).toEqual([["query"], ["path"], ["path"], ["pattern", "path"]]);
  });

  test("returns a section, and an error the agent can read", async () => {
    const { client } = await connect();
    const read = (path: string) =>
      client.callTool({ name: "cat", arguments: { path } });

    expect(await read("policies/refunds#Approval limits")).toMatchObject({
      isError: false,
      content: [{ type: "text", text: expect.stringContaining("$200") }],
    });
    expect(await read("policies/nope")).toMatchObject({
      isError: true,
      content: [
        {
          type: "text",
          text: expect.stringContaining(
            'There is no document at "policies/nope"',
          ),
        },
      ],
    });
  });

  test("sees only what a customer may read", async () => {
    const { client } = await connect();
    expect(await client.callTool({ name: "ls", arguments: {} })).toMatchObject({
      content: [{ type: "text", text: "faq/\npolicies/" }],
    });
  });
});

test("serve runs the tool as the actor present when it was made", async () => {
  const whole = knowledgeTools({ db }).filter(({ name }) => name === "ls");
  const list = async (role: Role) => {
    const [served] = withActor({ role }, () => whole.map((t) => serve(t)));
    // Called with no actor around it, as the SDK does from its own events.
    return served.handler({ path: "" }, {});
  };
  expect(await list("viewer")).toMatchObject({ isError: false });
  expect(await list("public")).toMatchObject({ isError: true });
});

describe("agents", () => {
  test("only the researcher has tools, and only the knowledge tools", () => {
    expect(agents.researcher.tools).toEqual(KNOWLEDGE_TOOLS);
    expect(agents.writer.tools).toEqual([]);
    expect(agents.editor.tools).toEqual([]);
  });
});

describe("foreground", () => {
  test("sets run_in_background to false and keeps the rest of the input", async () => {
    const input = {
      description: "Find the facts",
      prompt: "Why $200?",
      subagent_type: "researcher",
      run_in_background: true,
    };
    expect(await run(foreground, before(input))).toEqual({
      hookSpecificOutput: {
        hookEventName: "PreToolUse",
        updatedInput: { ...input, run_in_background: false },
      },
    });
  });

  test("sets it when the call leaves it out, and drops a model override", async () => {
    const input = { prompt: "Write", subagent_type: "writer", model: "opus" };
    expect(await run(foreground, before(input))).toEqual({
      hookSpecificOutput: {
        hookEventName: "PreToolUse",
        updatedInput: {
          prompt: "Write",
          subagent_type: "writer",
          run_in_background: false,
        },
      },
    });
  });
});

describe("guardrail", () => {
  test("blocks a researcher's fact without a source and names it", async () => {
    const output = await check(
      "researcher",
      "- Up to $200 per refund without approval [refunds policy]\n- Above $1,000, finance also approves it",
    );
    expect(output).toMatchObject({
      decision: "block",
      reason: expect.stringContaining("Run the researcher again"),
    });
    expect(output).toMatchObject({
      reason: expect.stringContaining("finance also approves it"),
    });
    expect(output).not.toMatchObject({
      reason: expect.stringContaining("Up to $200"),
    });
  });

  test.each([
    "Refunds go up to $200.",
    "- Refunds go up to $200 []",
    "- The [refunds policy] sets a limit of $200",
    "The documents do not allow refunds above $200",
  ])("blocks %j", async (text) => {
    expect(await check("researcher", text)).toMatchObject({
      decision: "block",
    });
  });

  test("passes sourced facts, headings, lead-ins, gaps and the agent's id", async () => {
    expect(
      await check(
        "researcher",
        [
          "## Refunds",
          "",
          "**Limits:**",
          "- Up to $200 without approval [refunds policy]",
          "2. **Above $200, a support lead approves [refunds policy].**",
          "---",
          "- Not found: how long a refund takes",
        ].join("\n"),
        "agentId: a1b2 (use SendMessage to continue this agent)",
      ),
    ).toEqual({});
  });

  // Word for word from live runs on claude-haiku-5-5, which these lines blocked.
  test.each([
    "The documents do not say why your refund was $200 instead of $250, and they do not include your order or refund record.",
    "The documents have no rule that explains a $200 refund on a $250 payment. The rules below may bear on it, but this does not show that the $200 figure comes from any of them.",
    "The documents don't hold this customer's order or refund record, so they can't say which deduction applied. The rules that bear on a $200 versus $250 difference are below.",
  ])("passes the researcher's not-found statement %j", async (statement) => {
    const fact =
      "- Up to $200 per refund can be issued without approval [policies/refunds#Approval limits]";
    expect(await check("researcher", `${statement}\n\n${fact}`)).toEqual({});
    // The statement doesn't let an unsourced fact through with it.
    expect(
      await check("researcher", `${statement}\n\nFinance approves it.`),
    ).toMatchObject({ decision: "block" });
  });

  test.each(["REVISE", "REVISE\nThe amount is wrong.", "**REVISE**: be exact"])(
    "blocks an editor's %j, which has no numbered edits",
    async (text) => {
      expect(await check("editor", text)).toMatchObject({
        decision: "block",
        reason: expect.stringContaining("Run the editor again"),
      });
    },
  );

  test.each([
    "APPROVED",
    'REVISE\n1. Change "$250" to "$200".',
    "**REVISE**\n\n1) **Amount**: say $200.",
  ])("passes an editor's %j", async (text) => {
    expect(await check("editor", text)).toEqual({});
  });

  test("leaves the writer alone", async () => {
    expect(await check("writer", "Your refund was $200.")).toEqual({});
  });

  test("passes a response that holds no finished text", async () => {
    const input = { subagent_type: "researcher" };
    for (const response of [undefined, { status: "async_launched" }]) {
      expect(await run(guardrail, after(input, response))).toEqual({});
    }
  });
});

describe("record", () => {
  test("traces handoffs and the researcher's own calls, with agent and time", async () => {
    const steps: TraceStep[] = [];
    let time = 1000;
    const hook = record(
      (step) => steps.push(step),
      () => time,
    );
    const handoff = { subagent_type: "researcher", prompt: "Why $200?" };
    const inside = {
      tool_name: "mcp__knowledge__cat",
      agent_id: "a1",
      agent_type: "researcher",
    };

    time = 1500;
    expect(await run(hook, before(handoff))).toEqual({});
    time = 2000;
    await run(hook, before({ path: "policies/refunds" }, inside));
    time = 2100;
    await run(hook, after({ path: "policies/refunds" }, "# Refunds", inside));
    time = 3000;
    await run(hook, after(handoff, { status: "completed", content: [] }));

    expect(steps).toEqual([
      { ms: 500, agent: "orchestrator", action: "asks researcher" },
      {
        ms: 1000,
        agent: "researcher",
        action: 'calls cat {"path":"policies/refunds"}',
      },
      {
        ms: 1100,
        agent: "researcher",
        action: "gets the result of cat",
      },
      {
        ms: 2000,
        agent: "orchestrator",
        action: "hears back from researcher",
      },
    ]);
  });
});

describe("explain", () => {
  const question = "Why was my refund only $200 when I paid $250?";

  const success = (result: string, is_error = false) => ({
    type: "result",
    subtype: "success",
    is_error,
    result,
    total_cost_usd: 0.02,
    num_turns: 4,
  });

  /**
   * A run that asks these agents in order, firing the hooks explain() passed
   * as the SDK would, then ends with this result. A call whose index is in
   * `unanswered` failed or was denied, so it gets no PostToolUse.
   */
  function scripted(
    asked: string[],
    result?: object,
    unanswered: number[] = [],
  ) {
    return vi.fn<Run>(async function* ({ options }) {
      const fire = async (
        input: PreToolUseHookInput | PostToolUseHookInput,
      ) => {
        for (const { matcher, hooks } of options?.hooks?.[
          input.hook_event_name
        ] ?? []) {
          if (matcher && matcher !== input.tool_name) continue;
          for (const hook of hooks) await run(hook, input);
        }
      };
      for (const [index, subagent_type] of asked.entries()) {
        await fire(before({ subagent_type }));
        if (unanswered.includes(index)) continue;
        await fire(
          after({ subagent_type }, { status: "completed", content: [] }),
        );
      }
      // Only the fields explain() reads.
      if (result) yield result as SDKMessage;
    });
  }

  const events = () => ({
    trace: vi.fn<(step: TraceStep) => void>(),
    text: vi.fn<(reply: string) => void>(),
  });

  test("returns an approved reply with its trace, cost and turns", async () => {
    const on = events();
    const reply = "We can refund up to $200 without approval.";
    const result = await explain(
      question,
      on,
      { db },
      scripted(
        ["researcher", "writer", "editor"],
        success(`APPROVED\n\n${reply}`),
      ),
    );

    expect(result).toMatchObject({
      approved: true,
      reply,
      cost: 0.02,
      turns: 4,
    });
    expect(result.trace.map(({ action }) => action)).toEqual([
      "asks researcher",
      "hears back from researcher",
      "asks writer",
      "hears back from writer",
      "asks editor",
      "hears back from editor",
    ]);
    expect(on.trace.mock.calls.map(([step]) => step)).toEqual(result.trace);
    expect(on.text.mock.calls).toEqual([[reply]]);
  });

  test("returns the latest draft and edits when it isn't approved", async () => {
    const rest = 'Your refund was $250.\n\n1. Change "$250" to "$200".';
    expect(
      await explain(
        question,
        events(),
        { db },
        scripted(["researcher"], success(`NOT APPROVED\n${rest}`)),
      ),
    ).toMatchObject({ approved: false, reply: rest });
  });

  test("doesn't approve a reply the editor never saw", async () => {
    const run = scripted(["researcher", "writer"], success("APPROVED\nHello."));
    expect(await explain(question, events(), { db }, run)).toMatchObject({
      approved: false,
      reply: "Hello.",
    });
  });

  test("doesn't approve when the writer ran after the last editor", async () => {
    const run = scripted(
      ["researcher", "writer", "editor", "writer"],
      success("APPROVED\nHello."),
    );
    expect(await explain(question, events(), { db }, run)).toMatchObject({
      approved: false,
    });
  });

  test("doesn't approve when the last editor call never returned", async () => {
    const run = scripted(
      ["researcher", "writer", "editor"],
      success("APPROVED\nHello."),
      [2],
    );
    expect(await explain(question, events(), { db }, run)).toMatchObject({
      approved: false,
    });
  });

  test("approves a revision the editor saw", async () => {
    const run = scripted(
      ["researcher", "writer", "editor", "writer", "editor"],
      success("APPROVED\nHello."),
    );
    expect(await explain(question, events(), { db }, run)).toMatchObject({
      approved: true,
    });
  });

  test("reads a bold verdict and strips it from the reply", async () => {
    const run = scripted(["editor"], success("**APPROVED**\n\nHello."));
    expect(await explain(question, events(), { db }, run)).toMatchObject({
      approved: true,
      reply: "Hello.",
    });
  });

  test.each([
    ["**APPROVED:** Hello.", true, "Hello."],
    ["APPROVED\n\n**Hello.**", true, "**Hello.**"],
    ["**NOT APPROVED**\n\nHello.", false, "Hello."],
  ])("reads the verdict in %j", async (text, approved, reply) => {
    const run = scripted(["editor"], success(text));
    expect(await explain(question, events(), { db }, run)).toMatchObject({
      approved,
      reply,
    });
  });

  test.each(["The editor said APPROVED.", "APPROVED", "**APPROVED**", ""])(
    "doesn't approve the final message %j",
    async (text) => {
      const run = scripted(["editor"], success(text));
      expect(await explain(question, events(), { db }, run)).toMatchObject({
        approved: false,
      });
    },
  );

  test.each([
    [
      {
        type: "result",
        subtype: "error_max_turns",
        is_error: true,
        errors: ["Reached maximum number of turns (24)"],
      },
      "error_max_turns): Reached maximum number of turns (24)",
    ],
    [success("Not logged in", true), "The run failed: Not logged in"],
    [undefined, "without a result"],
  ])("throws when the run ends with %j", async (result, message) => {
    const on = events();
    await expect(
      explain(question, on, { db }, scripted(["researcher"], result)),
    ).rejects.toThrow(message);
    expect(on.text).not.toHaveBeenCalled();
  });

  test("runs each agent on its own model, or all of them on one", async () => {
    const run = scripted(["editor"], success("APPROVED\nHello."));
    await explain(question, events(), { db }, run);
    await explain(question, events(), { db }, run, "claude-haiku-5-5");

    const models = run.mock.calls.map(([{ options }]) => [
      options?.model,
      ...Object.values(options?.agents ?? {}).map(({ model }) => model),
    ]);
    expect(models).toEqual([
      ["haiku", "haiku", "sonnet", "sonnet"],
      Array(4).fill("claude-haiku-5-5"),
    ]);
  });
});
