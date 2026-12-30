import { NextResponse, type NextRequest } from "next/server";

import { hasCredential, userOf } from "@/lib/auth";
import { customer } from "@/lib/customer";
import { PATH_HEADER, signInPath } from "@/lib/next-path";
import { isEmployeePath } from "@/lib/pages";
import { POLICY_SLUGS } from "@/lib/policy-slugs";
import { isVisitorId, VISITOR_COOKIE } from "@/lib/visitor";

// Proxy does three jobs on every page request:
//
// 1. It gives each browser an anonymous `visitor` id (a random UUID in an
//    httpOnly cookie). Analytics uses it as PostHog's distinct_id, so a funnel
//    can follow one browser without knowing who is using it.
//
// 2. With Cache Components a page sends its shell before a per-request
//    notFound() runs, so the status stays 200. Next.js says to check before
//    streaming starts, in Proxy: unmatched paths here answer a real 404.
//    Requests live in the database, which Proxy (Node.js runtime) can query,
//    so an id with no request behind it gets a 404. Policies are known at
//    build time, so any other slug gets a 404.
//
// 3. It sends whoever has no session cookie and no key from an employee page to
//    /sign-in. That only saves a trip: a made-up cookie passes. The page checks
//    who it is (src/lib/current-user.ts), and so does each Server Action, whose
//    POST passes here so that it can answer for itself.

const policySlugs: ReadonlySet<string> = new Set(
  POLICY_SLUGS[customer.knowledge],
);

/** A year: long enough to follow a browser through the funnel and back. */
const VISITOR_MAX_AGE = 60 * 60 * 24 * 365;

export async function proxy(request: NextRequest) {
  const { pathname, search } = request.nextUrl;
  // The browser can send any value; one Proxy didn't issue gets replaced.
  const known = request.cookies.get(VISITOR_COOKIE)?.value;
  const visitor = isVisitorId(known) ? undefined : crypto.randomUUID();

  // Pages read the id with cookies() during this same request, so a new id
  // also replaces any old one on the request that is forwarded to them. A page
  // can't see its own address, and needs it to come back to after signing in.
  const headers = new Headers(request.headers);
  headers.set(PATH_HEADER, `${pathname}${search}`);
  if (visitor) {
    const others = (headers.get("cookie") ?? "")
      .split(";")
      .map((pair) => pair.trim())
      .filter((pair) => pair !== "" && !pair.startsWith(`${VISITOR_COOKIE}=`));
    headers.set(
      "cookie",
      [...others, `${VISITOR_COOKIE}=${visitor}`].join("; "),
    );
  }

  const response = await answer(request, { request: { headers } });

  if (visitor) {
    response.cookies.set(VISITOR_COOKIE, visitor, {
      httpOnly: true,
      sameSite: "lax",
      secure: request.nextUrl.protocol === "https:",
      path: "/",
      maxAge: VISITOR_MAX_AGE,
    });
  }
  return response;
}

async function answer(
  request: NextRequest,
  init: { request: { headers: Headers } },
): Promise<NextResponse> {
  const { pathname, search } = request.nextUrl;
  const reads = request.method === "GET" || request.method === "HEAD";
  if (reads && isEmployeePath(pathname) && !hasCredential(request.headers)) {
    const path = signInPath(`${pathname}${search}`);
    return NextResponse.redirect(new URL(path, request.url));
  }
  if (await isMissing(pathname, request.headers)) {
    // Rewrites to a path no route serves, so Next.js renders the 404 page with
    // status 404.
    return NextResponse.rewrite(new URL("/404-not-found", request.url), init);
  }
  return NextResponse.next(init);
}

/**
 * True for a request or policy detail path with no record behind it. Only
 * those paths are checked, so other pages never query the database.
 */
async function isMissing(pathname: string, headers: Headers): Promise<boolean> {
  const segments = pathname.split("/");
  if (segments.length !== 3) return false;
  const [, section, id] = segments;
  // A trailing slash (/requests/) is the list page, not a detail path.
  if (id === "") return false;
  if (section === "policies") return !policySlugs.has(id);
  if (section === "requests") {
    if (id === "new") return false;
    try {
      // Loaded only here, so Proxy on any other page never loads the database
      // client, even on a cold start.
      const { query } = await import("@/lib/db");
      // A 404 would tell a stranger with a made-up cookie which ids exist. The
      // page sends them to sign in, whatever the id.
      if (!(await userOf(query, headers))) return false;
      const { requestExists } = await import("@/lib/requests");
      return !(await requestExists(id));
    } catch (error) {
      // Not known to be missing, so the page gets the request: it reads the
      // database itself, and its error page can show if that fails too.
      console.error("Proxy couldn't check whether a request exists:", error);
      return false;
    }
  }
  return false;
}

export const config = {
  // Every page, but not API routes, Next.js assets, the favicon or robots.txt.
  matcher: ["/((?!api/|api$|_next/|icon\\.svg$|robots\\.txt$).*)"],
};
