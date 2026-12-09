import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";

import { POLICY_SLUGS } from "@/lib/policy-slugs";

// With Cache Components a page sends its shell before a per-request
// notFound() runs, so the status stays 200. Next.js says to check before
// streaming starts, in Proxy: unmatched paths here answer a real 404.
// Proxy runs apart from the pages and must not read shared globals such as
// the in-memory request list, so it only rejects request ids that cannot
// exist. Policies are known at build time, so any other slug gets a 404.

const RequestId = z.uuid();
const policySlugs: ReadonlySet<string> = new Set(POLICY_SLUGS);

export function proxy(request: NextRequest) {
  const [, section, id] = request.nextUrl.pathname.split("/");
  if (section === "policies") {
    return policySlugs.has(id) ? undefined : notFound(request);
  }
  if (id === "new" || RequestId.safeParse(id).success) return;
  return notFound(request);
}

/** Rewrites to a path no route serves, so Next.js renders the 404 page with status 404. */
function notFound(request: NextRequest) {
  return NextResponse.rewrite(new URL("/404-not-found", request.url));
}

export const config = {
  matcher: ["/requests/:id", "/policies/:slug"],
};
