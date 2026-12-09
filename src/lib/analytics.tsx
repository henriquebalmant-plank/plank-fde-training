import "server-only";

import { io } from "next/cache";
import { cookies } from "next/headers";
import { after } from "next/server";

import { config } from "@/lib/config";
import { VISITOR_COOKIE } from "@/lib/visitor";

// Product analytics for the intake funnel, sent to PostHog from the server.
// The project key never reaches the browser, and nothing is sent when it is
// unset. Events name records (ids, team, status), never a person: no title,
// no details and no person profile.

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

  const visitor = (await cookies()).get(VISITOR_COOKIE)?.value;
  // The clock, random ids and after() itself are request-time values: under
  // Cache Components, io() keeps them out of a prerender.
  await io();
  // Proxy sets the cookie on every page, so it is missing only for a request
  // that skipped Proxy; a fresh id still counts the event without linking it.
  const distinctId = visitor ?? crypto.randomUUID();
  const timestamp = new Date().toISOString();

  after(async () => {
    try {
      const response = await fetch(`${host}/i/v0/e/`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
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
 * Tracks a page view from a Server Component. It reads a cookie, which is
 * request-time work under Cache Components, so render it inside <Suspense>:
 * the rest of the page still prerenders.
 */
export async function Track({
  event,
  properties,
}: {
  event: FunnelEvent;
  properties?: EventProperties;
}) {
  await track(event, properties);
  return null;
}
