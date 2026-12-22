// A browser an agent can drive, kept in bounds. The terminal loads it as plain
// Node, so it imports neither `server-only` nor `@/lib/config`.
import { isIP } from "node:net";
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

const isWeb = (url: URL) =>
  url.protocol === "http:" || url.protocol === "https:";

/**
 * Says whether a request may leave the browser: to the start site, or to a
 * public http(s) address by readPage's rule. A file:// start allows that one
 * file. It judges the URL alone, so a public-looking name that resolves to a
 * private address passes: the caller must also check what a name resolves to.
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
