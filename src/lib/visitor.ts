import { cookies } from "next/headers";
import { z } from "zod";

/** Cookie that holds the anonymous visitor id Proxy gives each browser. */
export const VISITOR_COOKIE = "visitor";

const VisitorId = z.uuid();

/**
 * True for a value Proxy could have issued. The cookie comes from the
 * browser, so anything else (empty, too long, made up) is ignored.
 */
export function isVisitorId(value: string | undefined): value is string {
  return VisitorId.safeParse(value).success;
}

/**
 * The visitor id of the current request, or undefined when the cookie is
 * missing or isn't a UUID. Proxy skips /api/*, so an API call can come
 * without one.
 */
export async function visitorId(): Promise<string | undefined> {
  const value = (await cookies()).get(VISITOR_COOKIE)?.value;
  return isVisitorId(value) ? value : undefined;
}

/**
 * Whose memories and limits these are: the signed-in user's, or else the
 * browser's. The prefix keeps the two apart. The browser picks its cookie's
 * value, so without it a cookie that holds a user's id would open that user's
 * memories.
 */
export function ownerOf(
  user: { id: string } | undefined,
  visitor: string | undefined,
): string | undefined {
  return user ? `user:${user.id}` : visitor;
}
