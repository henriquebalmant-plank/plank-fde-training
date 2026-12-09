import { NextResponse, type NextRequest } from "next/server";

import { POLICY_SLUGS } from "@/lib/policy-slugs";
import { requestExists } from "@/lib/requests";

// With Cache Components a page sends its shell before a per-request
// notFound() runs, so the status stays 200. Next.js says to check before
// streaming starts, in Proxy: unmatched paths here answer a real 404.
// Requests live in the database, which Proxy (Node.js runtime) can query, so
// an id with no request behind it gets a 404. Policies are known at build
// time, so any other slug gets a 404.

const policySlugs: ReadonlySet<string> = new Set(POLICY_SLUGS);

export async function proxy(request: NextRequest) {
  const [, section, id] = request.nextUrl.pathname.split("/");
  if (section === "policies") {
    return policySlugs.has(id) ? undefined : notFound(request);
  }
  if (id === "new" || (await requestExists(id))) return;
  return notFound(request);
}

/** Rewrites to a path no route serves, so Next.js renders the 404 page with status 404. */
function notFound(request: NextRequest) {
  return NextResponse.rewrite(new URL("/404-not-found", request.url));
}

export const config = {
  matcher: ["/requests/:id", "/policies/:slug"],
};
