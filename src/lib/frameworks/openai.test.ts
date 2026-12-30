import {
  InputGuardrailTripwireTriggered,
  MaxTurnsExceededError,
} from "@openai/agents";
import { APICallError } from "ai";
import { MockLanguageModelV4 } from "ai/test";
import { expect, test, vi } from "vitest";

import { withActor } from "../actor";
import topics from "../../../content/eval/topics.json";
import { query as db } from "../db";
import { costOf } from "../providers";
import { remit, runOpenAI as runOpenAIUnwrapped } from "./openai";
import { MAX_STEPS, MODEL } from "./researcher";

/** As someone who may use every tool of the run. */
const runOpenAI = (...args: Parameters<typeof runOpenAIUnwrapped>) =>
  withActor({ role: "viewer" }, () => runOpenAIUnwrapped(...args));

type Reply = Awaited<ReturnType<MockLanguageModelV4["doGenerate"]>>;

const options = { knowledge: { db } };
const finding = { fact: "Finance approves it.", source: "Refunds" };
const report = "Finance approves it (Refunds).";

/** One reply that calls these tools, or says the text. */
function reply(...parts: (string | [name: string, input: object])[]): Reply {
  return {
    content: parts.map((part, i) =>
      typeof part === "string"
        ? { type: "text", text: part }
        : {
            type: "tool-call",
            toolCallId: `call_${part[0]}_${i}`,
            toolName: part[0],
            input: JSON.stringify(part[1]),
          },
    ),
    finishReason: { unified: "stop", raw: undefined },
    usage: {
      inputTokens: { total: 100, noCache: 60, cacheRead: 30, cacheWrite: 10 },
      outputTokens: { total: 20, text: 20, reasoning: 0 },
    },
    warnings: [],
  };
}

const scripted = (...replies: Reply[]) =>
  new MockLanguageModelV4({ doGenerate: replies });

/** The names of the tools each request offered. */
const offered = (model: MockLanguageModelV4) =>
  model.doGenerateCalls.map(({ tools }) => tools?.map(({ name }) => name));

test("a question outside the remit throws before any model call", async () => {
  const model = scripted(reply("Paris"));
  await expect(
    runOpenAI("What is the capital of France?", options, model),
  ).rejects.toThrow(InputGuardrailTripwireTriggered);
  expect(model.doGenerateCalls).toHaveLength(0);
});

test("the remit is 20 subjects, matched as whole words, plurals included", async () => {
  expect(new Set(remit).size).toBe(20);
  const passes = async (question: string) => {
    // A model that ends the run at once: reaching it means the guardrail passed.
    const model = scripted(reply("Done"));
    await runOpenAI(question, options, model).catch(() => {});
    return model.doGenerateCalls.length === 1;
  };
  for (const subject of remit) {
    expect(await passes(`Tell me about ${subject}.`)).toBe(true);
  }
  expect(await passes("Who signs off INVOICES?")).toBe(true);
  expect(await passes("How late can deliveries be?")).toBe(true);
  expect(await passes("Where is the border of Spain?")).toBe(false);
  expect(await passes("Who was Stockhausen?")).toBe(false);
  for (const { question } of topics) expect(await passes(question)).toBe(true);
});

test("the Researcher hands off to the Writer, and the run sums both", async () => {
  const model = scripted(
    reply(["web_search", { query: "refund approval limits" }]),
    reply(["read_url", { url: "knowledge://policies/refunds" }]),
    // The finding is saved even when the handoff comes in the same reply.
    reply(["save_finding", finding], ["transfer_to_Writer", {}]),
    reply(["write_report", { report }]),
    reply("Done."),
  );
  const onTool = vi.fn();
  const result = await runOpenAI(
    "Who approves a refund of $1,500?",
    { ...options, onTool },
    model,
  );

  const research = [
    "web_search",
    "read_url",
    "save_finding",
    "transfer_to_Writer",
  ];
  expect(offered(model)).toEqual([
    research,
    research,
    research,
    ["write_report"],
    ["write_report"],
  ]);
  // The Writer reads what the Researcher found.
  const seen = JSON.stringify(model.doGenerateCalls[3].prompt);
  expect(seen).toContain("Above $1,000, finance also approves it.");

  // The handoff is not one of the shared tools.
  expect(onTool.mock.calls.map(([name]) => name)).toEqual([
    "web_search",
    "read_url",
    "save_finding",
    "write_report",
  ]);
  const usage = {
    inputTokens: 500,
    outputTokens: 100,
    cachedTokens: 150,
    cacheWriteTokens: 50,
  };
  expect(result).toEqual({
    report,
    findings: [finding],
    toolCalls: 4,
    usage,
    dollars: costOf(MODEL, usage),
    ms: expect.any(Number),
  });
});

test("the Writer never gets the Researcher's thinking, but keeps its own", async () => {
  const thinking = (text: string, next: Reply): Reply => ({
    ...next,
    content: [
      {
        type: "reasoning",
        text,
        providerMetadata: { anthropic: { signature: text } },
      },
      ...next.content,
    ],
  });
  const model = scripted(
    thinking("plan", reply(["save_finding", finding])),
    thinking("ready", reply(["transfer_to_Writer", {}])),
    thinking("draft", reply(["write_report", { report }])),
    reply("Done."),
  );
  await runOpenAI("Who approves a refund?", options, model);
  const sent = model.doGenerateCalls.map(({ prompt }) =>
    prompt.flatMap(({ content }) =>
      typeof content === "string"
        ? []
        : content.flatMap((p) => (p.type === "reasoning" ? [p.text] : [])),
    ),
  );
  expect(sent).toEqual([[], ["plan"], [], ["draft"]]);
  expect(JSON.stringify(model.doGenerateCalls[2].prompt)).toContain(
    finding.fact,
  );
});

test("a wrong call goes back to the model as an error", async () => {
  const model = scripted(
    // Not the Researcher's tool, then input the schema refuses.
    reply(["write_report", { report }]),
    reply(["save_finding", { fact: "No source." }]),
    reply(["transfer_to_Writer", {}]),
    reply(["write_report", { report }]),
    reply("Done."),
  );
  const result = await runOpenAI("Who approves a refund?", options, model);
  expect(result).toMatchObject({ report, findings: [], toolCalls: 2 });
  const seen = JSON.stringify(model.doGenerateCalls[2].prompt);
  expect(seen).toContain("Invalid input for save_finding");
});

test("a run that ends without a report fails, naming the agent", async () => {
  await expect(
    runOpenAI("Who approves a refund?", options, scripted(reply(report))),
  ).rejects.toThrow("Researcher ended the run without a report.");
});

test("a run stops at the step limit", async () => {
  const model = new MockLanguageModelV4({
    doGenerate: async () => reply(["web_search", { query: "refunds" }]),
  });
  await expect(
    runOpenAI("Who approves a refund?", options, model),
  ).rejects.toThrow(MaxTurnsExceededError);
  expect(model.doGenerateCalls).toHaveLength(MAX_STEPS);
});

test("retries an overload, but not a refused request", async () => {
  const failing = (statusCode: number) => {
    let calls = 0;
    return new MockLanguageModelV4({
      doGenerate: async () => {
        if (calls++ > 0) return reply("Done.");
        throw new APICallError({
          message: `status ${statusCode}`,
          url: "https://api.anthropic.com/v1/messages",
          requestBodyValues: {},
          statusCode,
        });
      },
    });
  };
  const overloaded = failing(529);
  await expect(
    runOpenAI("Who approves a refund?", options, overloaded),
  ).rejects.toThrow("without a report");
  expect(overloaded.doGenerateCalls).toHaveLength(2);

  const refused = failing(400);
  await expect(
    runOpenAI("Who approves a refund?", options, refused),
  ).rejects.toThrow("status 400");
  expect(refused.doGenerateCalls).toHaveLength(1);
});
