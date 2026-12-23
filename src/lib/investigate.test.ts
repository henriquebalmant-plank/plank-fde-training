import { MockLanguageModelV4 } from "ai/test";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import { query } from "./db";
import {
  investigate,
  type Entry,
  type InvestigateOptions,
} from "./investigate";
import { costOf } from "./providers";
import type { BrowserFactory } from "./tools/browse-site";

// The fallback of browse_site reads the page itself; no test goes online.
vi.mock("./web", async (original) => ({
  ...(await original<typeof import("./web")>()),
  readPage: async (url: string) => `The text of ${url}`,
}));

type Reply = Awaited<ReturnType<MockLanguageModelV4["doGenerate"]>>;

const question = "Can a support agent approve a $250 refund alone?";

const usage: Reply["usage"] = {
  inputTokens: { total: 10, noCache: 10, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: 5, text: 5, reasoning: 0 },
};
/** What one reply costs on Haiku: 10 x $0.10 + 5 x $0.50 per million. */
const REPLY = 0.0000035;
const dollars = (replies: number) =>
  expect.closeTo(replies * REPLY, 10) as number;

/** A reply that calls one tool, after a thought when there is one. */
const call = (toolName: string, input: unknown, thought?: string): Reply => ({
  content: [
    ...(thought ? [{ type: "text" as const, text: thought }] : []),
    {
      type: "tool-call",
      toolCallId: `call-${toolName}`,
      toolName,
      input: JSON.stringify(input),
    },
  ],
  finishReason: { unified: "tool-calls", raw: undefined },
  usage,
  warnings: [],
});

const answer = (text: string): Reply => ({
  content: [{ type: "text", text }],
  finishReason: { unified: "stop", raw: undefined },
  usage,
  warnings: [],
});

/** A model that gives these replies in order, and fails if asked for more. */
function scripted(...replies: Reply[]) {
  let n = 0;
  return new MockLanguageModelV4({
    modelId: "claude-haiku-5-5",
    doGenerate: async () => {
      const next = replies[n++];
      if (!next) throw new Error("The script has no more replies");
      return next;
    },
  });
}

/** A model that never answers, until its call is aborted. */
const stuck = () =>
  new MockLanguageModelV4({
    modelId: "claude-haiku-5-5",
    doGenerate: ({ abortSignal }) =>
      new Promise((_resolve, reject) => {
        abortSignal?.addEventListener("abort", () =>
          reject(new Error("aborted")),
        );
      }),
  });

/** Runs the question on these models, scripted when given as replies. */
async function run(
  analyst: Reply[],
  specialist: Reply[] | MockLanguageModelV4 = [],
  options: Partial<InvestigateOptions> = {},
) {
  const models = {
    analyst: scripted(...analyst),
    specialist: Array.isArray(specialist)
      ? scripted(...specialist)
      : specialist,
  };
  const result = await investigate(question, models, {
    knowledge: { db: query },
    ...options,
  });
  return { result, ...models };
}

const offered = (model: MockLanguageModelV4) =>
  model.doGenerateCalls[0].tools?.map((t) => t.name).sort();

/** The system prompt and the task of a model's nth request, as JSON. */
const sent = (model: MockLanguageModelV4, n = 0) =>
  JSON.stringify(model.doGenerateCalls[n].prompt);

/** A log entry in short: its agent, then what it did. */
function brief(entry: Entry): string {
  switch (entry.kind) {
    case "thought":
      return `${entry.agent}: ${entry.text}`;
    case "tool":
      return `${entry.agent} > ${entry.name}${entry.failed ? " (failed)" : ""}`;
    case "done":
      return `${entry.agent} done: ${entry.outcome}, ${entry.steps} steps`;
  }
}

/** The results of the analyst's calls. */
const results = (log: Entry[]) =>
  log.flatMap((e) =>
    e.kind === "tool" && e.agent === "analyst" ? [e.result] : [],
  );

/** Opens fake browsers; the first crashes at its nth screenshot, if told. */
function fakeBrowsers(crashAt = Infinity) {
  const act = async () => {};
  const close = vi.fn(async () => {});
  const browser = vi.fn<BrowserFactory>(async () => {
    const first = browser.mock.calls.length === 1;
    let shots = 0;
    return {
      goto: act,
      async screenshot() {
        if (first && ++shots >= crashAt) throw new Error("Target crashed");
        return new Uint8Array([0x89, 0x50, 0x4e, 0x47]);
      },
      click: act,
      type: act,
      press: act,
      scroll: act,
      wait: act,
      url: () => "https://example.com/",
      close,
    };
  });
  return { browser, close };
}

/** One step of the browser agent, on the same model as the specialist. */
const step = (action: object) => answer(JSON.stringify(action));

const limit = {
  fact: "Up to $200 per refund without approval",
  source: "policies/refunds#Approval limits",
};
const report =
  "No. Above $200, a support lead approves the refund (policies/refunds#Approval limits).";

const askKnowledge = call("ask_knowledge_base", { question });
const askWeb = call("ask_web", {
  question: "What does https://example.com say?",
});
const save = call("save_finding", limit);
const write = call("write_report", { report });

describe("investigate", () => {
  test("delegates to the knowledge specialist and reports its source", async () => {
    const logged: Entry[] = [];
    const spend = vi.fn();
    const { result } = await run(
      [
        call("ask_knowledge_base", { question }, "I'll ask the documents."),
        write,
      ],
      [
        call("find", { query: "refund approval limit" }),
        save,
        answer("No: up to $200 (policies/refunds#Approval limits)."),
      ],
      { on: { log: (entry) => logged.push(entry), spend } },
    );

    expect(result).toMatchObject({
      report,
      findings: [limit],
      stopped: "answered",
    });
    expect(result.report).toContain(result.findings[0].source);
    // The course's order: a call is logged once its result is in.
    expect(result.log.map(brief)).toEqual([
      "analyst: I'll ask the documents.",
      "knowledge > find",
      "knowledge > save_finding",
      "knowledge: No: up to $200 (policies/refunds#Approval limits).",
      "knowledge done: answered, 3 steps",
      "analyst > ask_knowledge_base",
      "analyst > write_report",
      "analyst done: answered, 2 steps",
    ]);
    expect(logged).toEqual(result.log);
    expect(result.log[1]).toMatchObject({
      at: expect.any(Date),
      input: { query: "refund approval limit" },
      result: expect.stringContaining("policies/refunds#Approval limits"),
    });
    expect(result.cost).toEqual({
      analyst: dollars(2),
      knowledge: dollars(3),
      web: 0,
    });
    expect(result.total).toEqual(dollars(5));
    expect(result.log[4]).toMatchObject({ dollars: dollars(3) });
    expect(spend).toHaveBeenCalledTimes(5);
  });

  test("counts a call at the price of the model that answered it", async () => {
    const response = { modelId: "claude-sonnet-5-5" };
    const { result } = await run([{ ...write, response }]);
    const sonnet = costOf("claude-sonnet-5-5", {
      inputTokens: 10,
      outputTokens: 5,
    });
    expect(result.cost.analyst).toBeCloseTo(sonnet, 10);
  });

  test("gives each agent its own prompt and tools", async () => {
    const { analyst, specialist } = await run(
      [askKnowledge, askWeb, write],
      [answer("$200."), answer("Nothing.")],
    );
    expect(offered(analyst)).toEqual([
      "ask_knowledge_base",
      "ask_web",
      "save_finding",
      "write_report",
    ]);
    expect(sent(analyst)).toContain("You are the research analyst");
    expect(offered(specialist)).toEqual([
      "cat",
      "find",
      "grep",
      "ls",
      "save_finding",
    ]);
    expect(sent(specialist, 0)).toContain("You are the knowledge specialist");
    expect(sent(specialist, 1)).toContain("You are the web specialist");
  });

  test("tells the next specialist what is known so far", async () => {
    const { specialist } = await run(
      [askKnowledge, askWeb, write],
      [save, answer("$200."), answer("Nothing new.")],
    );
    expect(specialist.doGenerateCalls[0].prompt.at(-1)).toMatchObject({
      role: "user",
      content: [{ text: question }],
    });
    // Only the findings are shared, not the first specialist's messages.
    expect(specialist.doGenerateCalls[2].prompt.slice(1)).toMatchObject([
      {
        role: "user",
        content: [
          {
            text:
              "What does https://example.com say?\n\nKnown so far:\n" +
              "- Up to $200 per refund without approval (policies/refunds#Approval limits)",
          },
        ],
      },
    ]);
  });

  test("web_search needs a Brave key, and uses the given fetch", async () => {
    const without = await run([askWeb, write], [answer("Nothing.")]);
    expect(offered(without.specialist)).not.toContain("web_search");
    expect(sent(without.specialist)).toContain("You have no web search");

    const fetch = vi.fn<typeof globalThis.fetch>(async () =>
      Response.json({
        web: {
          results: [
            {
              title: "Refund law",
              url: "https://example.com/law",
              description: "Rules.",
            },
          ],
        },
      }),
    );
    const { result, specialist } = await run(
      [askWeb, write],
      [call("web_search", { query: "refund law" }), answer("Rules.")],
      { braveKey: "test-key", fetch },
    );
    expect(offered(specialist)).toContain("web_search");
    expect(fetch).toHaveBeenCalledOnce();
    expect(result.log[0]).toMatchObject({
      agent: "web",
      name: "web_search",
      failed: false,
      result: expect.stringContaining("https://example.com/law"),
    });
  });

  test("a specialist at its step limit says so and keeps its findings", async () => {
    const { result } = await run(
      [askKnowledge, write],
      [save, ...Array.from({ length: 8 }, () => call("ls", {}))],
    );
    expect(result.log.map(brief)).toContain("knowledge done: steps, 8 steps");
    expect(results(result.log)[0]).toBe(
      "The knowledge specialist stopped at its limit (steps) before it answered.\n" +
        "It saved:\n- Up to $200 per refund without approval (policies/refunds#Approval limits)",
    );
    expect(result).toMatchObject({ report, findings: [limit] });
  });

  test("a specialist without an answer says so", async () => {
    const { result } = await run([askKnowledge, write], [answer(" ")]);
    expect(results(result.log)[0]).toBe(
      "The knowledge specialist ended without an answer.",
    );
  });

  test("goes on when a specialist's model call fails, and bills what it used", async () => {
    // The script ends after one reply, so the second call throws.
    const { result } = await run([askKnowledge, write], [save]);
    expect(results(result.log)[0]).toBe(
      "ask_knowledge_base failed: The script has no more replies",
    );
    expect(result).toMatchObject({ report, findings: [limit] });
    expect(result.cost.knowledge).toEqual(dollars(1));
  });

  test("fails when the analyst's model call fails", async () => {
    await expect(run([])).rejects.toThrow("The script has no more replies");
  });

  test("a wrong path goes back to the specialist as an error", async () => {
    const { result } = await run(
      [askKnowledge, write],
      [call("cat", { path: "policies/returns" }), answer("Not found.")],
    );
    expect(result.log[0]).toMatchObject({
      name: "cat",
      failed: true,
      result: expect.stringContaining(
        'There is no document at "policies/returns"',
      ),
    });
    expect(result.stopped).toBe("answered");
  });

  test("takes a plain text answer as the report", async () => {
    const { result } = await run([save, answer(report)]);
    expect(result).toMatchObject({
      report,
      findings: [limit],
      stopped: "answered",
    });
  });

  test("keeps the findings when the analyst ends with an empty answer", async () => {
    const { result } = await run([save, answer("")]);
    expect(result.report).toContain("(answered) before a report was written");
    expect(result.report).toContain(limit.fact);
  });

  test("returns the findings when a limit cuts the analyst off", async () => {
    const { result } = await run(
      [askKnowledge, write],
      [save, answer("$200.")],
      { limits: { steps: 1 } },
    );
    expect(result.stopped).toBe("steps");
    expect(result.report).toBe(
      "The investigation stopped (steps) before a report was written.\n\n" +
        "Findings so far:\n" +
        "- Up to $200 per refund without approval (policies/refunds#Approval limits)",
    );
  });

  test("says so when a cut-off run saved nothing", async () => {
    const { result } = await run([askKnowledge], [answer("Nothing.")], {
      limits: { dollars: 0.000001 },
    });
    expect(result.stopped).toBe("dollars");
    expect(result.report).toContain("No findings were saved.");
  });

  test("keeps each run's findings apart", async () => {
    const other = { fact: "Book economy", source: "policies/travel#Booking" };
    const [first, second] = await Promise.all([
      run([save, write]),
      run([call("save_finding", other), write]),
    ]);
    expect(first.result.findings).toEqual([limit]);
    expect(second.result.findings).toEqual([other]);
  });
});

describe("browsing a site", () => {
  const browse = call("browse_site", {
    url: "https://example.com",
    task: "Find what it is for.",
  });
  const said = answer("It is a demo (https://example.com).");
  const done = step({ type: "done", why: "It says so", result: "A demo." });

  test("goes on with the page's text when the browser gives up", async () => {
    const { browser, close } = fakeBrowsers();
    const { result, specialist } = await run(
      [askWeb, write],
      [
        browse,
        step({ type: "give_up", why: "It asks", reason: "It needs a sign-in" }),
        said,
      ],
      { browser },
    );
    expect(offered(specialist)).toEqual([
      "browse_site",
      "read_url",
      "save_finding",
    ]);
    expect(result.log[0]).toMatchObject({
      agent: "web",
      name: "browse_site",
      failed: false,
    });
    const text = (result.log[0] as { result: string }).result;
    expect(text).toMatch(
      /^The browser could not finish \(gave_up: It needs a sign-in\)\. The page's text instead:/,
    );
    expect(text).toContain("The text of https://example.com");
    expect(browser).toHaveBeenCalledExactlyOnceWith("https://example.com");
    expect(close).toHaveBeenCalledOnce();
    expect(result).toMatchObject({ report, stopped: "answered" });
  });

  test("tries again in a new browser, and bills both attempts to the web agent", async () => {
    // The first browser crashes after one model call.
    const { browser, close } = fakeBrowsers(2);
    const { result } = await run(
      [askWeb, write],
      [browse, step({ type: "click", why: "Open", x: 5, y: 5 }), done, said],
      { browser },
    );
    expect(browser).toHaveBeenCalledTimes(2);
    expect(close).toHaveBeenCalledTimes(2);
    expect(result.log[0]).toMatchObject({ result: "A demo.", failed: false });
    // The specialist's 2 calls and 1 in each browser; its ✓ line agrees.
    expect(result.cost).toEqual({
      analyst: dollars(2),
      knowledge: 0,
      web: dollars(4),
    });
    expect(result.log.find((e) => e.kind === "done")).toMatchObject({
      agent: "web",
      steps: 2,
      dollars: dollars(4),
    });
    expect(result.total).toEqual(dollars(6));
  });
});

describe("the time limits", () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  test("a specialist out of time fails, and the analyst goes on", async () => {
    const running = run([askKnowledge, write], stuck());
    await vi.advanceTimersByTimeAsync(90_000);
    const { result } = await running;

    expect(result.log.map(brief)).toEqual([
      "knowledge done: time, 1 steps",
      "analyst > ask_knowledge_base (failed)",
      "analyst > write_report",
      "analyst done: answered, 2 steps",
    ]);
    expect(results(result.log)[0]).toBe(
      "ask_knowledge_base failed: The knowledge specialist stopped at its limit (time) before it answered.",
    );
    expect(result).toMatchObject({ report, stopped: "answered" });
  });

  test("the analyst's time also ends the specialist at work", async () => {
    const specialist = stuck();
    const running = run([askKnowledge, write], specialist, {
      limits: { ms: 1000 },
    });
    await vi.advanceTimersByTimeAsync(1000);
    const { result } = await running;

    expect(result.stopped).toBe("time");
    expect(specialist.doGenerateCalls[0].abortSignal?.aborted).toBe(true);
    // The specialist's end is in the log although the analyst stopped waiting.
    const briefs = result.log.map(brief);
    expect(briefs[0]).toBe("knowledge done: time, 1 steps");
    expect(briefs.at(-1)).toMatch(/^analyst done: time/);
    expect(vi.getTimerCount()).toBe(0);
  });
});
