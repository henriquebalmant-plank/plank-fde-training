import { APICallError } from "ai";

/** What /api/chat sends when no model could answer. */
export const modelDown = (assistant: string) =>
  `${assistant} cannot reach its model right now. Try again in a minute.`;

/**
 * What to tell the person when a reply fails. The route's own words when the
 * chat refused because of its rate limit: they say to wait, and "Try again"
 * right away would fail too. The same when no model could be reached.
 */
export function failureText(
  error: Error | undefined,
  assistant: string,
): string {
  const down = modelDown(assistant);
  if (error?.message === down) return down;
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
