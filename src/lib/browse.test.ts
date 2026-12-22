import { MockLanguageModelV4 } from "ai/test";
import { describe, expect, test, vi } from "vitest";

import { browse, type Browser, type Step } from "./browser-agent";

const START = "https://portal.example/invoices";
const GOAL = "Find the payment status of invoice INV-4411.";
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47]);

type Action = Step["action"];

/** A model that answers with each reply in turn, then repeats the last. */
function scripted(...actions: (Action | "not an action")[]) {
  let call = 0;
  return new MockLanguageModelV4({
    doGenerate: async () => ({
      content: [
        {
          type: "text",
          text: JSON.stringify(actions[Math.min(call++, actions.length - 1)]),
        },
      ],
      finishReason: { unified: "stop", raw: undefined },
      usage: {
        inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 },
        outputTokens: { total: 1, text: 1, reasoning: 0 },
      },
      warnings: [],
    }),
  });
}

/** A browser that writes down what it is told; `broken` addresses don't load. */
function fakeBrowser(broken: string[] = []) {
  const log: string[] = [];
  let url = "about:blank";
  const browser: Browser = {
    async goto(address) {
      log.push(`goto ${address}`);
      if (broken.includes(address)) throw new Error("net::ERR_FAILED");
      url = address;
    },
    async screenshot() {
      return PNG;
    },
    async click(x, y) {
      log.push(`click ${x},${y}`);
    },
    async type(text) {
      log.push(`type ${text}`);
    },
    async press(key) {
      log.push(`press ${key}`);
    },
    async scroll(dy) {
      log.push(`scroll ${dy}`);
    },
    async wait(ms) {
      log.push(`wait ${ms}`);
    },
    url: () => url,
    async close() {
      log.push("close");
    },
  };
  return { browser, log };
}

/** The user message of one model call: its text as JSON, and its file part. */
function sent(model: MockLanguageModelV4, call: number) {
  const message = model.doGenerateCalls[call].prompt.at(-1)!;
  const [text, file] = message.content as [{ text: string }, unknown];
  return { data: JSON.parse(text.text), file };
}

const click: Action = { type: "click", why: "Focus", x: 300, y: 200 };
const typing: Action = { type: "type", why: "Enter it", text: "INV-4411" };
const lookUp: Action = { type: "click", why: "Look up", x: 500, y: 200 };
const done: Action = { type: "done", why: "It shows", result: "Paid." };

describe("browse", () => {
  test("runs four steps to done", async () => {
    const { browser, log } = fakeBrowser();
    const seen: Step[] = [];
    const spend = vi.fn();
    const result = await browse(
      GOAL,
      START,
      scripted(click, typing, lookUp, done),
      browser,
      { on: { step: (step) => seen.push(step), spend } },
    );

    const steps = [click, typing, lookUp, done].map((action) => ({ action }));
    expect(result).toEqual({
      status: "done",
      result: "Paid.",
      steps,
      usage: { inputTokens: 4, outputTokens: 4 },
    });
    expect(spend.mock.calls).toEqual(
      Array(4).fill(["mock-model-id", { inputTokens: 1, outputTokens: 1 }]),
    );
    expect(seen).toEqual(steps);
    expect(log).toEqual([
      `goto ${START}`,
      "click 300,200",
      "type INV-4411",
      "click 500,200",
    ]);
  });

  test("shows the model the goal, the page, the screenshot and its history", async () => {
    const model = scripted(click, done);
    await browse(GOAL, START, model, fakeBrowser().browser);

    expect(sent(model, 0).data).toEqual({
      task: GOAL,
      address: START,
      viewport: { width: 1024, height: 768 },
      actionsSoFar: [],
    });
    expect(sent(model, 1).data.actionsSoFar).toEqual([{ action: click }]);
    expect(sent(model, 1).file).toMatchObject({
      type: "file",
      mediaType: "image/png",
      data: { type: "data", data: PNG },
    });
  });

  test("ends when the model gives up", async () => {
    const giveUp: Action = {
      type: "give_up",
      why: "It asks for a password",
      reason: "The portal needs a sign-in",
    };
    expect(
      await browse(GOAL, START, scripted(giveUp), fakeBrowser().browser),
    ).toEqual({
      status: "gave_up",
      result: "The portal needs a sign-in",
      steps: [{ action: giveUp }],
      usage: { inputTokens: 1, outputTokens: 1 },
    });
  });

  test("reports the tokens of a reply that isn't an action", async () => {
    const spend = vi.fn();
    await expect(
      browse(GOAL, START, scripted("not an action"), fakeBrowser().browser, {
        on: { spend },
      }),
    ).rejects.toThrow(/No object generated/);
    expect(spend).toHaveBeenCalledExactlyOnceWith("mock-model-id", {
      inputTokens: 1,
      outputTokens: 1,
    });
  });

  test("stops at the step limit", async () => {
    const model = scripted(click);
    const result = await browse(GOAL, START, model, fakeBrowser().browser, {
      maxSteps: 3,
    });

    expect(result.status).toBe("stopped");
    expect(result.result).toBe("Stopped after 3 steps");
    expect(result.steps).toHaveLength(3);
    expect(model.doGenerateCalls).toHaveLength(3);
  });

  test("records a goto that fails and goes on", async () => {
    const bad = "http://127.0.0.1/";
    const goto: Action = { type: "goto", why: "Try it", url: bad };
    const model = scripted(goto, done);
    const { browser } = fakeBrowser([bad]);
    const { status, steps } = await browse(GOAL, START, model, browser);

    expect(status).toBe("done");
    expect(steps[0]).toEqual({ action: goto, outcome: "page did not load" });
    expect(sent(model, 1).data.actionsSoFar).toEqual([steps[0]]);
  });

  test("records a start page that fails, for the model to see", async () => {
    const model = scripted(done);
    await browse(GOAL, START, model, fakeBrowser([START]).browser);

    expect(sent(model, 0).data.actionsSoFar).toMatchObject([
      { action: { type: "goto", url: START }, outcome: "page did not load" },
    ]);
  });

  test("never clicks outside the screenshot, and caps a wait", async () => {
    const outside: Action = { ...click, x: 1024 };
    const wait: Action = { type: "wait", why: "Loading", ms: 60_000 };
    const { browser, log } = fakeBrowser();
    const { steps } = await browse(
      GOAL,
      START,
      scripted(outside, wait, done),
      browser,
    );

    expect(steps[0].outcome).toMatch(/outside the screenshot/);
    expect(log).toEqual([`goto ${START}`, "wait 5000"]);
  });
});
