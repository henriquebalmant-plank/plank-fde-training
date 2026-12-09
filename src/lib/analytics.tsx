import "server-only";

import { io } from "next/cache";
import { cookies, headers } from "next/headers";
import { unstable_rethrow } from "next/navigation";
import { after } from "next/server";

import { config } from "@/lib/config";
import { isVisitorId, VISITOR_COOKIE } from "@/lib/visitor";

// Product analytics for the intake funnel, sent to PostHog from the server.
// The project key never reaches the browser, and nothing is sent when it is
// unset. Events name records (ids, team, status), never a person: no title,
// no details and no person profile.

/** How long a capture may take before it is dropped. */
const CAPTURE_TIMEOUT_MS = 2000;

/** The intake funnel, in order. */
export type FunnelEvent =
  | "request_form_viewed"
  | "request_submitted"
  | "request_viewed"
  | "request_status_changed";

/** Record ids and enum values only: never free text someone typed. */
export type EventProperties = Record<string, string | number | boolean>;

/**
 * Sends an event to PostHog once the response is finished, so tracking never
 * slows a page or an action down. Call it while rendering (it reads the
 * visitor cookie) or from a Server Action.
 */
export async function track(
  event: FunnelEvent,
  properties: EventProperties = {},
): Promise<void> {
  const { key, host } = config.posthog;
  if (!key) return;

  try {
    await schedule(event, properties, key, host);
  } catch (error) {
    // Next.js's own control-flow errors must pass through.
    unstable_rethrow(error);
    // Tracking runs after the action has saved its change, so a failure here
    // must not turn a saved change into an error for the person.
    console.error(`Tracking ${event} failed`, error);
  }
}

/** Reads the visitor id, then queues the capture for after the response. */
async function schedule(
  event: FunnelEvent,
  properties: EventProperties,
  key: string,
  host: string,
): Promise<void> {
  const visitor = (await cookies()).get(VISITOR_COOKIE)?.value;
  // The clock, random ids and after() itself are request-time values: under
  // Cache Components, io() keeps them out of a prerender.
  await io();
  // Proxy sets a valid cookie on every page, so it is missing (or invalid)
  // only for a request that skipped Proxy; a fresh id still counts the event
  // without linking it.
  const distinctId = isVisitorId(visitor) ? visitor : crypto.randomUUID();
  const timestamp = new Date().toISOString();

  after(async () => {
    try {
      const response = await fetch(`${host}/i/v0/e/`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        // A slow PostHog must not keep the function running.
        signal: AbortSignal.timeout(CAPTURE_TIMEOUT_MS),
        body: JSON.stringify({
          api_key: key,
          event,
          distinct_id: distinctId,
          properties: {
            ...properties,
            // Anonymous event: PostHog keeps no person profile for it.
            $process_person_profile: false,
          },
          timestamp,
        }),
      });
      if (!response.ok) {
        console.error(`PostHog rejected ${event}: HTTP ${response.status}`);
      }
    } catch (error) {
      // Analytics is best-effort: a failed send must not break anything.
      console.error(`PostHog capture of ${event} failed`, error);
    }
  });
}

/**
 * Tracks a page view from a Server Component. It reads request data, which is
 * request-time work under Cache Components, so render it inside <Suspense>:
 * the rest of the page still prerenders.
 *
 * A page also renders as the response to a Server Action on it (a status
 * change, a form that failed validation). That is not a new view, so it is
 * not tracked: the action tracks its own event.
 */
export async function Track({
  event,
  properties,
}: {
  event: FunnelEvent;
  properties?: EventProperties;
}) {
  if (!(await isActionResponse())) await track(event, properties);
  return null;
}

/**
 * True when this render answers a Server Action. With JavaScript the browser
 * sends a Next-Action header; without it the form posts a body, so the
 * request has a Content-Type. A plain page view (a GET) has neither.
 */
async function isActionResponse(): Promise<boolean> {
  const requestHeaders = await headers();
  return (
    requestHeaders.has("next-action") || requestHeaders.has("content-type")
  );
}
