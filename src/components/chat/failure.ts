import { APICallError } from "ai";

/**
 * What to tell the person when a reply fails. The route's own words when the
 * chat refused because of its rate limit: they say to wait, and "Try again"
 * right away would fail too.
 */
export function failureText(error: Error | undefined): string {
  if (APICallError.isInstance(error) && error.statusCode === 429) {
    try {
      const body: unknown = JSON.parse(error.responseBody ?? "");
      if (
        typeof body === "object" &&
        body !== null &&
        "error" in body &&
        typeof body.error === "string"
      ) {
        return body.error;
      }
    } catch {
      // Not from the route: a firewall's 429, for example.
    }
    return "Too many messages. Wait a moment, then try again.";
  }
  return "The reply didn’t finish.";
}
