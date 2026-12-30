// Where to go after signing in. The address comes from the browser, so it may
// lead anywhere.

/** Request header in which Proxy tells a page its own path and query. */
export const PATH_HEADER = "x-workbot-path";

const SIGN_IN = "/sign-in";

// Only to parse against: whatever it is, only a path leaves this file.
const ORIGIN = "http://workbot.invalid";

/** `next` as a path on this site, or "/" when it leads anywhere else. */
export function safeNext(next: string | null | undefined): string {
  if (!next || !URL.canParse(next, ORIGIN)) return "/";
  const url = new URL(next, ORIGIN);
  const path = `${url.pathname}${url.search}${url.hash}`;
  // The browser parses the path once more. "/.//attacker.example" is on this
  // site the first time, and leaves "//attacker.example".
  if (url.origin !== ORIGIN || new URL(path, ORIGIN).origin !== ORIGIN) {
    return "/";
  }
  return url.pathname === SIGN_IN ? "/" : path;
}

/** The sign-in page's address, with the page to come back to. */
export function signInPath(next: string | null | undefined): string {
  const path = safeNext(next);
  return path === "/" ? SIGN_IN : `${SIGN_IN}?next=${encodeURIComponent(path)}`;
}
