import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";

// With Cache Components a page sends its shell before a per-request
// notFound() runs, so the status stays 200. Next.js says to check before
// streaming starts, in Proxy: unmatched paths here answer a real 404.
// Proxy runs apart from the pages and must not read shared globals such as
// the in-memory request list, so it only rejects ids that cannot exist.

const RequestId = z.uuid();

export function proxy(request: NextRequest) {
  const [, , id] = request.nextUrl.pathname.split("/");
  if (id === "new" || RequestId.safeParse(id).success) return;
  return notFound(request);
}

/** Rewrites to a path no route serves, so Next.js renders the 404 page with status 404. */
function notFound(request: NextRequest) {
  return NextResponse.rewrite(new URL("/404-not-found", request.url));
}

export const config = {
  matcher: "/requests/:id",
};
