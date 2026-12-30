import { MockLanguageModelV4 } from "ai/test";
import { describe, expect, test, vi } from "vitest";

import type { Browser, Step } from "../browser-agent";
import { actingAs } from "../fixtures/acting";
import { costOf } from "../providers";
import { browseSiteTool } from "./browse-site";

const URL = "https://portal.example/invoices";
const INPUT = { url: URL, task: "Find the status of invoice INV-4411." };
const HAIKU = "claude-haiku-5-5";
const USAGE = { inputTokens: 1000, outputTokens: 100 };

type Action = Step["action"];
const click: Action = { type: "click", why: "Look up", x: 500, y: 200 };
const done: Action = { type: "done", why: "It shows", result: "Paid." };
const giveUp: Action = {
  type: "give_up",
  why: "It asks for a password",
  reason: "The portal needs a sign-in",
};

/** A model that answers with each action in turn, then repeats the last. */
function scripted(...actions: Action[]) {
  let call = 0;
  return new MockLanguageModelV4({
    modelId: HAIKU,
    doGenerate: async () => ({
      content: [
        {
          type: "text",
          text: JSON.stringify(actions[Math.min(call++, actions.length - 1)]),
        },
      ],
      finishReason: { unified: "stop", raw: undefined },
      usage: {
        inputTokens: {
          total: 1000,
          noCache: 1000,
          cacheRead: 0,
          cacheWrite: 0,
        },
        outputTokens: { total: 100, text: 100, reasoning: 0 },
      },
      warnings: [],
    }),
  });
}

/** A browser that logs its calls and crashes at the nth screenshot, if told. */
function fakeBrowser(log: string[], crashAt = Infinity): Browser {
  let shots = 0;
  const act = (name: string) => async () => void log.push(name);
  return {
    goto: act("goto"),
    async screenshot() {
      if (++shots >= crashAt) throw new Error("Target crashed");
      return new Uint8Array([0x89, 0x50, 0x4e, 0x47]);
    },
    click: act("click"),
    type: act("type"),
    press: act("press"),
    scroll: act("scroll"),
    wait: act("wait"),
    url: () => URL,
    close: act("close"),
  };
}

/** The tool, run by an agent. */
const browseSite = (options: Parameters<typeof browseSiteTool>[0]) =>
  actingAs("agent", [browseSiteTool(options)])[0];

describe("browse_site", () => {
  test("returns the page's text when the agent gives up", async () => {
    const log: string[] = [];
    const browser = vi.fn(async () => fakeBrowser(log));
    const readPage = vi.fn(async () => "a".repeat(7_000));
    const result = await browseSite({
      model: scripted(giveUp),
      browser,
      readPage,
    }).run(INPUT);

    expect(
      result.startsWith(
        "The browser could not finish (gave_up: The portal needs a sign-in). The page's text instead:",
      ),
    ).toBe(true);
    expect(result).toContain("<untrusted_web_content");
    expect(result.match(/a{100,}/)![0]).toHaveLength(6_000);
    expect(readPage).toHaveBeenCalledExactlyOnceWith(URL);
    // Giving up is an answer, not a fault: no second try.
    expect(log).toEqual(["goto", "close"]);
  });

  test("starts a new browser when one throws midway, and bills both", async () => {
    const log: string[] = [];
    const browser = vi
      .fn<(start: string) => Promise<Browser>>()
      .mockResolvedValueOnce(fakeBrowser(log, 2))
      .mockResolvedValueOnce(fakeBrowser(log));
    const readPage = vi.fn(async () => "unused");
    const spend = vi.fn();
    const result = await browseSite({
      model: scripted(click, done),
      browser,
      readPage,
      on: { spend },
    }).run(INPUT);

    expect(result).toBe("Paid.");
    expect(browser.mock.calls).toEqual([[URL], [URL]]);
    expect(log).toEqual(["goto", "click", "close", "goto", "close"]);
    expect(readPage).not.toHaveBeenCalled();
    expect(spend.mock.calls).toEqual([
      [HAIKU, USAGE],
      [HAIKU, USAGE],
    ]);
    const dollars = spend.mock.calls.reduce(
      (sum, [model, usage]) => sum + costOf(model, usage),
      0,
    );
    expect(dollars).toBeCloseTo(2 * costOf(HAIKU, USAGE));
  });

  test.each([
    ["an answer", JSON.stringify(done), 1],
    // Not an action: it is paid for too, and tried again in a new browser.
    ["a reply it can't read", "Paid.", 2],
  ])("bills %s to the model that gave it", async (_what, text, calls) => {
    // As a chain does after a fallback: Haiku's id, and Sonnet's reply.
    const model = new MockLanguageModelV4({
      modelId: HAIKU,
      doGenerate: async (options) => ({
        ...(await scripted(done).doGenerate(options)),
        content: [{ type: "text", text }],
        response: { modelId: "claude-sonnet-5-5" },
      }),
    });
    const spend = vi.fn();
    await browseSite({
      model,
      browser: async () => fakeBrowser([]),
      readPage: async () => "Invoices",
      on: { spend },
    }).run(INPUT);
    expect(spend.mock.calls).toEqual(
      Array.from({ length: calls }, () => ["claude-sonnet-5-5", USAGE]),
    );
  });

  test("falls back when the browser never starts", async () => {
    const browser = vi.fn(async () => {
      throw new Error("Chrome is not installed");
    });
    const result = await browseSite({
      model: scripted(done),
      browser,
      readPage: async () => "Invoices",
    }).run(INPUT);

    expect(browser).toHaveBeenCalledTimes(2);
    expect(result).toMatch(
      /^The browser could not finish \(failed: Chrome is not installed\)\. The page's text instead:\n/,
    );
  });

  test("stops after 8 steps", async () => {
    const model = scripted(click);
    const result = await browseSite({
      model,
      browser: async () => fakeBrowser([]),
      readPage: async () => "Invoices",
    }).run(INPUT);

    expect(model.doGenerateCalls).toHaveLength(8);
    expect(result).toContain("(stopped: Stopped after 8 steps)");
  });

  test("keeps the answer when the browser doesn't close", async () => {
    const browser = vi.fn(async () => ({
      ...fakeBrowser([]),
      close: async () => {
        throw new Error("Already closed");
      },
    }));
    const tool = browseSite({ model: scripted(done), browser });

    expect(await tool.run(INPUT)).toBe("Paid.");
    expect(browser).toHaveBeenCalledTimes(1);
  });

  test("fails with both reasons when the page can't be read either", async () => {
    const tool = browseSite({
      model: scripted(giveUp),
      browser: async () => fakeBrowser([]),
      readPage: async () => {
        throw new Error("HTTP 403");
      },
    });

    await expect(tool.run(INPUT)).rejects.toThrow(
      /gave_up: The portal needs a sign-in.*could not be read either: HTTP 403/,
    );
  });
});
