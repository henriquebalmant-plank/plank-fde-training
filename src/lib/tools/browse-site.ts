// The browse_site tool: a browser agent (browser-agent.ts) for one page, with
// the page's text as the fallback. The terminal loads it as plain Node, so it
// imports neither `server-only` nor `@/lib/config`.
import type { LanguageModel } from "ai";
import { z } from "zod";

import {
  browse,
  chromeBrowser,
  type Browser,
  type BrowseResult,
} from "../browser-agent";
import type { Usage } from "../providers";
import { tool, type Tool } from "../tool";
import { readPage as readPublicPage } from "../web";
import { untrusted } from "./web";

/** Model calls per browser run. */
const MAX_STEPS = 8;
/** The most characters of page text the fallback returns. */
const MAX_TEXT_CHARS = 6_000;

/** Opens a browser for a start address. */
export type BrowserFactory = (start: string) => Promise<Browser>;

export type BrowseSiteOptions = {
  model: Exclude<LanguageModel, string>;
  /**
   * Default: Chrome, on public addresses only. chromeBrowser itself trusts its
   * start address, private or not, and here a model picks that address.
   */
  browser?: BrowserFactory;
  on?: {
    /** After every model call, those of failed attempts too. */
    spend?(model: string, usage: Usage): void;
  };
  /** The fallback's page reader. Default: readPage from ../web. */
  readPage?: (url: string) => Promise<string>;
};

type Outcome = { status: BrowseResult["status"] | "failed"; result: string };

/** Chrome with no trusted start site, so every address must be public. */
const publicChrome: BrowserFactory = () => chromeBrowser("about:blank");

const messageOf = (error: unknown) =>
  error instanceof Error ? error.message : String(error);

/**
 * browse_site({ url, task }). A run that throws (Chrome didn't start, it
 * crashed) gets one more try in a new browser. When the agent doesn't finish,
 * the result says so and carries the page's text instead. It fails only when
 * the text can't be read either.
 */
export function browseSiteTool({
  model,
  browser: open = publicChrome,
  on,
  readPage = readPublicPage,
}: BrowseSiteOptions): Tool {
  return tool({
    name: "browse_site",
    access: "agent",
    description:
      "Do a task on a public web page in a real browser: click, type, scroll and read the screen. " +
      "Call it when the answer needs interaction or JavaScript, such as a search form or a tab; " +
      "read_url is faster and cheaper for plain text. " +
      'Example: {"url": "https://example.com/pricing", "task": "Find the monthly price of the Team plan"}. ' +
      "Returns the answer or, when the browser can't finish, the page's text.",
    input: z.object({
      url: z.url().describe("The full http or https URL to start at"),
      task: z.string().min(1).describe("What to find or do, in one sentence"),
    }),
    async run({ url, task }) {
      const once = async (): Promise<Outcome> => {
        const browser = await open(url);
        try {
          return await browse(task, url, model, browser, {
            maxSteps: MAX_STEPS,
            on: { spend: on?.spend },
          });
        } finally {
          // A browser that crashed may not close; that must not hide the
          // answer or the first error.
          await browser.close().catch(() => {});
        }
      };
      const failed = (error: unknown): Outcome => ({
        status: "failed",
        result: messageOf(error),
      });

      const { status, result } = await once().catch(once).catch(failed);
      if (status === "done") return result;

      const outcome = `The browser could not finish (${status}: ${result}).`;
      const text = await readPage(url).catch((error: unknown) => {
        throw new Error(
          `${outcome} The page's text could not be read either: ${messageOf(error)}`,
        );
      });
      if (!text) throw new Error(`${outcome} The page has no readable text.`);
      // Don't end on half of a surrogate pair.
      const cut = text.slice(0, MAX_TEXT_CHARS).replace(/[\ud800-\udbff]$/, "");
      return `${outcome} The page's text instead:\n${untrusted(url, cut)}`;
    },
  });
}
