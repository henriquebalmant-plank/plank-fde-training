import { MockLanguageModelV4 } from "ai/test";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import { withActor } from "./actor";
import { query } from "./db";
import {
  investigate as investigateUnwrapped,
  type Entry,
  type InvestigateOptions,
} from "./investigate";
import { customerSections } from "./knowledge-tools";
import type { BrowserFactory } from "./tools/browse-site";

/** As someone who may use every tool of the run. */
const investigate = (...args: Parameters<typeof investigateUnwrapped>) =>
  withActor({ role: "agent" }, () => investigateUnwrapped(...args));

// No test goes online: example.com's text is made up. Any other address goes
// to the real reader, which refuses a private one before it connects.
vi.mock("./web", async (original) => {
  const web = await original<typeof import("./web")>();
  return {
    ...web,
    readPage: async (url: string) =>
      url === "https://example.com"
        ? `The text of ${url}`
        : web.readPage(url, {}),
  };
});

type Reply = Awaited<ReturnType<MockLanguageModelV4["doGenerate"]>>;

const question = "Can a support agent approve a $250 refund alone?";

/** What replies cost on Haiku: 10 x $0.10 + 5 x $0.50 per million each. */
const dollars = (replies: number) =>
  expect.closeTo(replies * 0.0000035, 10) as number;

const reply = (
  content: Reply["content"],
  unified: Reply["finishReason"]["unified"],
): Reply => ({
  content,
  finishReason: { unified, raw: undefined },
  usage: {
    inputTokens: { total: 10, noCache: 10, cacheRead: 0, cacheWrite: 0 },
    outputTokens: { total: 5, text: 5, reasoning: 0 },
  },
  warnings: [],
});

/** A reply that calls one tool, after a thought when there is one. */
const call = (toolName: string, input: unknown, thought?: string) =>
  reply(
    [
      ...(thought ? [{ type: "text" as const, text: thought }] : []),
      {
        type: "tool-call",
        toolCallId: `call-${toolName}`,
        toolName,
        input: JSON.stringify(input),
      },
    ],
    "tool-calls",
  );

/** One step of the browser agent, which runs on the same model. */
const step = (action: object) =>
  reply([{ type: "text", text: JSON.stringify(action) }], "stop");

/** Runs the question on a model that gives these replies in order. */
async function run(
  replies: Reply[],
  options: Partial<InvestigateOptions> = {},
) {
  const left = [...replies];
  const model = new MockLanguageModelV4({
    modelId: "claude-haiku-5-5",
    doGenerate: async () => {
      const next = left.shift();
      if (!next) throw new Error("The script has no more replies");
      return next;
    },
  });
  const result = await investigate(question, model, {
    knowledge: { db: query, sections: customerSections },
    ...options,
  });
  const offered = model.doGenerateCalls[0].tools?.map((t) => t.name).sort();
  return { result, offered };
}

/** A log entry in short. */
function brief(entry: Entry): string {
  switch (entry.kind) {
    case "thought":
      return entry.text;
    case "tool":
      return `> ${entry.name}${entry.failed ? " (failed)" : ""}`;
    case "done":
      return `done: ${entry.outcome}, ${entry.steps} steps`;
  }
}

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

const limit = {
  fact: "Up to $200 per refund without approval",
  source: "policies/refunds#Approval limits",
};
const report =
  "No. Above $200, a support lead approves the refund (policies/refunds#Approval limits).";
const save = call("save_finding", limit);
const write = call("write_report", { report });
const browse = call("browse_site", {
  url: "https://example.com",
  task: "Find what it is for.",
});

test("searches the documents, saves a fact and reports it", async () => {
  const logged: Entry[] = [];
  const spend = vi.fn();
  const search = call(
    "find",
    { query: "refund approval limit" },
    "I'll search the documents.",
  );
  const { result, offered } = await run([search, save, write], {
    on: { log: (entry) => logged.push(entry), spend },
  });

  expect(result).toMatchObject({
    report,
    findings: [limit],
    stopped: "answered",
    total: dollars(3),
  });
  expect(result.log.map(brief)).toEqual([
    "I'll search the documents.",
    "> find",
    "> save_finding",
    "> write_report",
    "done: answered, 3 steps",
  ]);
  expect(result.log[1]).toMatchObject({
    at: expect.any(Date),
    input: { query: "refund approval limit" },
    result: expect.stringContaining("policies/refunds#Approval limits"),
  });
  expect(logged).toEqual(result.log);
  expect(spend).toHaveBeenCalledTimes(3);

  const tools = [
    "browse_site",
    "cat",
    "find",
    "grep",
    "ls",
    "read_url",
    "save_finding",
    "write_report",
  ];
  expect(offered).toEqual(tools);
  // web_search needs a key.
  const withKey = await run([write], { braveKey: "test-key" });
  expect(withKey.offered).toEqual([...tools, "web_search"].sort());
});

test("goes on with the page's text when the browser gives up", async () => {
  const { browser, close } = fakeBrowsers();
  const { result } = await run(
    [
      browse,
      step({ type: "give_up", why: "It asks", reason: "It needs a sign-in" }),
      write,
    ],
    { browser },
  );
  expect(result.log[0]).toMatchObject({ name: "browse_site", failed: false });
  const text = (result.log[0] as { result: string }).result;
  expect(text).toMatch(
    /^The browser could not finish \(gave_up: It needs a sign-in\)\. The page's text instead:/,
  );
  expect(text).toContain("The text of https://example.com");
  expect(browser).toHaveBeenCalledExactlyOnceWith("https://example.com");
  expect(close).toHaveBeenCalledOnce();
  expect(result).toMatchObject({ report, stopped: "answered" });
});

test("tries again when the browser fails midway, and bills both attempts", async () => {
  // The first browser crashes after one model call.
  const { browser, close } = fakeBrowsers(2);
  const { result } = await run(
    [
      browse,
      step({ type: "click", why: "Open", x: 5, y: 5 }),
      step({ type: "done", why: "It says so", result: "A demo." }),
      write,
    ],
    { browser },
  );
  expect(browser).toHaveBeenCalledTimes(2);
  expect(close).toHaveBeenCalledTimes(2);
  expect(result.log[0]).toMatchObject({ result: "A demo.", failed: false });
  // The agent's 2 calls and 1 in each browser.
  expect(result.total).toEqual(dollars(4));
  expect(result.log.at(-1)).toMatchObject({ steps: 2, dollars: dollars(4) });
});

test("reads a page that its caller has in the cache", async () => {
  await query(
    `insert into cache (caller, key, value, fetched_at)
     values ('admin', 'read_url:https://example.com/', $1, now())`,
    [{ value: "Kept text" }],
  );
  const { result } = await run(
    [call("read_url", { url: "https://example.com/" }), write],
    { cache: { caller: "admin" } },
  );
  expect(result.log[0]).toMatchObject({
    failed: false,
    result: expect.stringMatching(/^As of [^]*Kept text/),
  });
});

test("refuses a private address, and the agent goes on", async () => {
  const { result } = await run([
    call("read_url", { url: "http://169.254.169.254/latest/meta-data" }),
    write,
  ]);
  expect(result.log[0]).toMatchObject({
    name: "read_url",
    failed: true,
    result: expect.stringMatching(/not a public address|private/i),
  });
  expect(result).toMatchObject({ report, stopped: "answered" });
});

describe("the limits", () => {
  beforeEach(() => void vi.useFakeTimers({ toFake: ["setTimeout"] }));
  afterEach(() => void vi.useRealTimers());

  test("end the run, which returns what it saved", async () => {
    const { result } = await run([save, write], { limits: { steps: 1 } });
    expect(result.stopped).toBe("steps");
    expect(result.report).toBe(
      "The investigation stopped (steps) before a report was written.\n\n" +
        "Findings so far:\n" +
        "- Up to $200 per refund without approval (policies/refunds#Approval limits)",
    );

    const dear = await run([call("ls", {})], { limits: { dollars: 1e-6 } });
    expect(dear.result.stopped).toBe("dollars");
    expect(dear.result.report).toContain("No findings were saved.");

    // A model that never answers is cut off when the time is up.
    const model = new MockLanguageModelV4({
      modelId: "claude-haiku-5-5",
      doGenerate: () => new Promise(() => {}),
    });
    const running = investigate(question, model, {
      knowledge: { db: query, sections: customerSections },
      limits: { ms: 1000 },
    });
    await vi.advanceTimersByTimeAsync(1000);
    expect((await running).stopped).toBe("time");
    expect(model.doGenerateCalls[0].abortSignal?.aborted).toBe(true);
  });
});
