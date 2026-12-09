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
