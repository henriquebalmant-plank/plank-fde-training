import { AIMessage, HumanMessage } from "@langchain/core/messages";
import { fakeModel } from "@langchain/core/testing";
import { MemorySaver } from "@langchain/langgraph";
import { expect, test, vi } from "vitest";

import { withActor } from "../actor";
import { query as db } from "../db";
import { costOf } from "../providers";
import {
  researchGraph,
  runLangGraph as runLangGraphUnwrapped,
} from "./langgraph";
import { MAX_STEPS, MODEL } from "./researcher";

/** As someone who may use every tool of the run. */
const runLangGraph = (...args: Parameters<typeof runLangGraphUnwrapped>) =>
  withActor({ role: "viewer" }, () => runLangGraphUnwrapped(...args));

const QUESTION = "Who approves a refund of $1,500?";
const FIRST = { fact: "Up to $200 needs no approval.", source: "Refunds" };
const SECOND = { fact: "Above $1,000, finance approves.", source: "Refunds" };
const REPORT = "Finance approves it (Refunds).";

type Call = { name: string; args: Record<string, unknown> };
let ids = 0;

/** A reply of 100 input and 10 output tokens, starting with its thinking. */
function reply(text: string, ...calls: Call[]) {
  const toolCalls = calls.map((call) => ({ ...call, id: `call_${ids++}` }));
  return new AIMessage({
    content: [
      { type: "thinking", thinking: "", signature: "signed" },
      ...(text ? [{ type: "text", text }] : []),
      ...toolCalls.map(({ id, name, args }) => ({
        type: "tool_use",
        id,
        name,
        input: args,
      })),
    ],
    tool_calls: toolCalls,
    usage_metadata: { input_tokens: 100, output_tokens: 10, total_tokens: 110 },
  });
}

const save = (args: typeof FIRST): Call => ({ name: "save_finding", args });
const read = {
  name: "read_url",
  args: { url: "knowledge://policies/refunds" },
};
const plan = () => reply("- The approval limits");
const report = () =>
  reply("", { name: "write_report", args: { report: REPORT } });

test("plans, researches with the tools, then writes the report", async () => {
  const model = fakeModel()
    .respond(plan())
    .respond(reply("", read, save(FIRST)))
    .respond(reply("", save(SECOND)))
    .respond(reply("The findings answer it."))
    .respond(report());
  const bindTools = vi.spyOn(model, "bindTools");
  const onTool = vi.fn();
  const result = await runLangGraph(
    QUESTION,
    { knowledge: { db }, onTool },
    model,
  );

  const usage = {
    inputTokens: 500,
    outputTokens: 50,
    cachedTokens: 0,
    cacheWriteTokens: 0,
  };
  expect(result).toEqual({
    report: REPORT,
    findings: [FIRST, SECOND],
    toolCalls: 4,
    usage,
    dollars: costOf(MODEL, usage),
    ms: expect.any(Number),
  });
  expect(result.dollars).toBeGreaterThan(0);
  expect(onTool.mock.calls.map(([name]) => name)).toEqual([
    "read_url",
    "save_finding",
    "save_finding",
    "write_report",
  ]);

  // Only write can write the report, and it must.
  expect(
    bindTools.mock.calls.map(([tools]) =>
      tools.map((tool) => "name" in tool && tool.name),
    ),
  ).toEqual([["web_search", "read_url", "save_finding"], ["write_report"]]);
  expect(model.calls.map(({ options }) => options.tool_choice)).toEqual([
    undefined,
    undefined,
    undefined,
    undefined,
    "write_report",
  ]);

  // The first research call ends on a user message that holds the plan.
  const opening = model.calls[1].messages.at(-1);
  expect(HumanMessage.isInstance(opening)).toBe(true);
  expect(opening?.text).toContain(QUESTION);
  expect(opening?.text).toContain("- The approval limits");
  expect(opening?.text).toContain("You write the report in the next step.");
  // The next one reads the tools' results.
  expect(model.calls[2].messages.map(({ text }) => text).join()).toContain(
    "# Refunds",
  );

  // Research sends the thinking back. Write has other tools, so it doesn't.
  expect(JSON.stringify(model.calls[3].messages)).toContain("signed");
  const written = model.calls[4].messages;
  expect(JSON.stringify(written)).not.toContain("signed");
  expect(HumanMessage.isInstance(written.at(-1))).toBe(true);
});

test("a run that was killed continues without redoing its findings", async () => {
  const model = fakeModel()
    .respond(plan())
    .respond(reply("", save(FIRST)))
    .respond(new Error("killed"))
    .respond(reply("", save(SECOND)))
    .respond(reply("Done."))
    .respond(report());
  const onTool = vi.fn();
  const checkpointer = new MemorySaver();
  const config = { configurable: { thread_id: "t1" } };
  const options = { knowledge: { db }, onTool };

  const killed = researchGraph(options, model, checkpointer);
  await expect(killed.invoke({ question: QUESTION }, config)).rejects.toThrow(
    "killed",
  );

  // A new graph, as in a new process: only the checkpointer is the same.
  const graph = researchGraph(options, model, checkpointer);
  const saved = await graph.getState(config);
  expect(saved.next).toEqual(["research"]);
  expect(saved.values.findings).toEqual([FIRST]);
  expect(saved.values.toolCalls).toBe(1);
  expect(saved.values.usage.inputTokens).toBe(200);

  const state = await graph.invoke(null, config);
  expect(state.report).toBe(REPORT);
  expect(state.findings).toEqual([FIRST, SECOND]);
  expect(state.toolCalls).toBe(3);
  // 5 replies in all: the plan and the first finding weren't paid for twice.
  expect(state.usage.inputTokens).toBe(500);
  expect(onTool.mock.calls.map(([, input]) => input)).toEqual([
    FIRST,
    SECOND,
    { report: REPORT },
  ]);
});

test("a model that never stops calling tools still has to write", async () => {
  const model = fakeModel().respond(plan());
  for (let i = 0; i < MAX_STEPS - 2; i++) {
    model.respond(reply("", save({ ...FIRST, fact: `Fact ${i}` })));
  }
  model.respond(report());
  const result = await runLangGraph(QUESTION, { knowledge: { db } }, model);
  expect(model.callCount).toBe(MAX_STEPS);
  expect(result.report).toBe(REPORT);
  expect(result.findings).toHaveLength(MAX_STEPS - 2);
});

test("a failed tool call goes back to the model as an error", async () => {
  const model = fakeModel()
    .respond(plan())
    .respond(reply("", { name: "write_report", args: { report: "Early" } }))
    .respond(reply(""))
    .respond(report());
  const result = await runLangGraph(QUESTION, { knowledge: { db } }, model);
  expect(model.calls[2].messages.at(-1)).toMatchObject({
    status: "error",
    content: expect.stringContaining('no tool named "write_report"'),
  });
  expect(result.report).toBe(REPORT);
});

test("fails when the model writes no report", async () => {
  const model = fakeModel()
    .respond(plan())
    .respond(reply("Done."))
    .respond(reply("No."));
  await expect(
    runLangGraph(QUESTION, { knowledge: { db } }, model),
  ).rejects.toThrow("The model wrote no report");
});
