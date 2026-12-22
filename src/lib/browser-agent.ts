// A browser an agent can drive, kept in bounds. The terminal loads it as plain
// Node, so it imports neither `server-only` nor `@/lib/config`.
import { isIP } from "node:net";
import { chromium } from "playwright-core";
import { boundedProxy } from "./browser-proxy";
import { isBlockedAddress } from "./tools/web";

/** The page size in pixels. Fixed, because the model clicks by coordinates. */
export const VIEWPORT = { width: 1024, height: 768 };

/** What an agent can do with a browser. */
export interface Browser {
  /** Rejects when the load fails or is blocked. */
  goto(url: string): Promise<void>;
  /** The visible page as a PNG. */
  screenshot(): Promise<Uint8Array>;
  click(x: number, y: number): Promise<void>;
  type(text: string): Promise<void>;
  press(key: "Enter" | "Escape" | "Tab"): Promise<void>;
  scroll(dy: number): Promise<void>;
  wait(ms: number): Promise<void>;
  url(): string;
  close(): Promise<void>;
}

const LOAD_TIMEOUT_MS = 15_000;

const isWeb = (url: URL) =>
  url.protocol === "http:" || url.protocol === "https:";

/**
 * Says whether a request may leave the browser: to the start site, or to a
 * public http(s) address by readPage's rule. A file:// start allows that one
 * file. It judges the URL alone, so a public-looking name that resolves to a
 * private address passes here; boundedProxy refuses it as it connects.
 */
export function bounds(start: string): (request: string) => boolean {
  const home = new URL(start);
  return (request) => {
    if (!URL.canParse(request)) return false;
    const url = new URL(request);
    if (url.protocol === "file:") {
      return (
        home.protocol === "file:" &&
        url.host === home.host &&
        url.pathname === home.pathname
      );
    }
    if (!isWeb(url)) return false;
    if (url.origin === home.origin) return true;
    if (url.username || url.password) return false;
    // URL keeps IPv6 literals in brackets and turns IPv4 forms such as
    // 2130706433 into dotted decimal.
    const host = url.hostname.replace(/^\[|\]$/g, "").replace(/\.$/, "");
    if (isIP(host)) return !isBlockedAddress(host);
    return !/(^|\.)(localhost|internal)$/.test(host);
  };
}

/**
 * The Chrome installed on this machine, headless, opened for one start site.
 * Pages are untrusted, so every request must pass bounds(start): the route
 * checks each one, and the proxy also checks redirects, WebSockets and what
 * each host name resolves to.
 */
export async function chromeBrowser(start: string): Promise<Browser> {
  const allowed = bounds(start);
  const proxy = await boundedProxy(start, allowed);
  const chrome = await chromium
    .launch({
      channel: "chrome",
      headless: true,
      proxy: { server: proxy.address },
    })
    .catch((error) => {
      proxy.close();
      throw error;
    });
  const close = async () => {
    await chrome.close();
    proxy.close();
  };
  try {
    const context = await chrome.newContext({
      viewport: VIEWPORT,
      serviceWorkers: "block",
    });
    await context.route("**/*", (route) =>
      allowed(route.request().url())
        ? route.continue()
        : route.abort("blockedbyclient"),
    );
    // An open dialog blocks every later action, in popups too. Dismissing
    // "Leave this page?" would keep the agent on the page, so accept that one.
    context.on("dialog", (dialog) => {
      const answer =
        dialog.type() === "beforeunload" ? dialog.accept() : dialog.dismiss();
      answer.catch(() => {}); // The page closed first.
    });
    const page = await context.newPage();
    return {
      async goto(url) {
        try {
          await page.goto(url, { timeout: LOAD_TIMEOUT_MS });
        } catch (error) {
          // Chrome opens its error page just after the load fails. Wait for
          // it, or it interrupts the next goto.
          await page
            .waitForEvent("framenavigated", {
              predicate: (frame) => frame === page.mainFrame(),
              timeout: 1_000,
            })
            .catch(() => {});
          throw error;
        }
      },
      screenshot: () => page.screenshot(),
      click: (x, y) => page.mouse.click(x, y),
      type: (text) => page.keyboard.type(text),
      press: (key) => page.keyboard.press(key),
      scroll: (dy) => page.mouse.wheel(0, dy),
      wait: (ms) => page.waitForTimeout(ms),
      url: () => page.url(),
      close,
    };
  } catch (error) {
    await close();
    throw error;
  }
}
