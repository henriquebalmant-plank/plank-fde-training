import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  EVENT_LIMIT,
  MAX_MINUTES,
  posthogServer,
  stripPostHogProperties,
} from "@/mcp/posthog";

const NOW = new Date("2026-12-09T12:00:00.000Z");
const PROJECT = "https://us.posthog.com/api/projects/804064";

type FakeResponse = { status?: number; body: unknown };

/** A fake fetch that records each URL and answers with the next response. */
function fakeFetch(...responses: FakeResponse[]) {
  const calls: { url: URL; authorization: string | null }[] = [];
  const fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    calls.push({
      url: new URL(String(input)),
      authorization: new Headers(init?.headers).get("Authorization"),
    });
    const next = responses.shift() ?? { body: { results: [] } };
    return new Response(JSON.stringify(next.body), {
      status: next.status ?? 200,
    });
  });
  return { fetch: fetch as unknown as typeof globalThis.fetch, calls };
}

let client: Client | undefined;

async function connect(fetch: typeof globalThis.fetch) {
  const server = posthogServer({
    host: "https://us.posthog.com/",
    projectId: "804064",
    personalKey: "phx_test",
    fetch,
    now: () => NOW,
  });
  const [clientTransport, serverTransport] =
    InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport);
  client = new Client({ name: "test", version: "1.0.0" });
  await client.connect(clientTransport);
  return client;
}

async function call(
  fetch: typeof globalThis.fetch,
  name: string,
  args: Record<string, unknown> = {},
) {
  const c = await connect(fetch);
  const result = await c.callTool({ name, arguments: args });
  const content = result.content as { type: string; text: string }[];
  return { isError: result.isError === true, text: content[0].text };
}

afterEach(async () => {
  await client?.close();
  client = undefined;
});

const submitted = {
  event: "request_submitted",
  distinct_id: "visitor-1",
  timestamp: "2026-12-09T11:58:00.000Z",
  properties: {
    requestId: "REQ-7",
    team: "Finance",
    $lib: "web",
    $ip: "1.2.3.4",
  },
};

describe("posthogServer", () => {
  it("offers the three tools", async () => {
    const c = await connect(fakeFetch().fetch);
    const { tools } = await c.listTools();
    expect(tools.map((tool) => tool.name).sort()).toEqual([
      "check-event-fired",
      "get-event-definitions",
      "get-events",
    ]);
  });

  it("marks its three tools as read-only", async () => {
    const c = await connect(fakeFetch().fetch);
    const { tools } = await c.listTools();
    expect(tools.map((tool) => tool.annotations?.readOnlyHint)).toEqual([
      true,
      true,
      true,
    ]);
  });

  describe("errors", () => {
    it("includes PostHog's detail in the error", async () => {
      const { fetch } = fakeFetch({
        status: 403,
        body: { detail: "API key missing required scope" },
      });
      const { isError, text } = await call(fetch, "get-events");
      expect(isError).toBe(true);
      expect(text).toContain("403");
      expect(text).toContain("API key missing required scope");
      expect(text).not.toContain("phx_test");
    });

    it("hides the personal key if PostHog's detail repeats it", async () => {
      const { fetch } = fakeFetch({
        status: 401,
        // The key straddles the cut, so cutting first would leave part of it.
        body: { detail: `${"x".repeat(295)}phx_test` },
      });
      const { text } = await call(fetch, "get-events");
      expect(text).not.toContain("phx_");
    });

    it("cuts a long detail", async () => {
      const { fetch } = fakeFetch({
        status: 403,
        body: { detail: "x".repeat(5000) },
      });
      const { text } = await call(fetch, "get-events");
      expect(text).toContain("xxx");
      expect(text.length).toBeLessThan(600);
    });

    it("reports an answer that isn't the expected JSON", async () => {
      const html = async () => new Response("<!doctype html><p>Log in</p>");
      const answers = [html, fakeFetch({ body: {} }).fetch];
      for (const fetch of answers) {
        const { isError, text } = await call(fetch, "get-events");
        expect(isError).toBe(true);
        expect(text).toContain("wasn't the JSON expected");
        await client?.close();
      }
    });
  });

  describe("get-events", () => {
    it("builds the events URL from every filter and sends the personal key", async () => {
      const { fetch, calls } = fakeFetch({ body: { results: [] } });
      await call(fetch, "get-events", {
        event: "request_submitted",
        visitor: "visitor-1",
        minutes: 10,
      });

      expect(calls).toHaveLength(1);
      const { url, authorization } = calls[0];
      expect(`${url.origin}${url.pathname}`).toBe(`${PROJECT}/events/`);
      expect(Object.fromEntries(url.searchParams)).toEqual({
        limit: String(EVENT_LIMIT),
        event: "request_submitted",
        distinct_id: "visitor-1",
        after: "2026-12-09T11:50:00.000Z",
      });
      expect(authorization).toBe("Bearer phx_test");
    });

    it("sends only the limit when no filter is given", async () => {
      const { fetch, calls } = fakeFetch({ body: { results: [] } });
      await call(fetch, "get-events");
      expect(Object.fromEntries(calls[0].url.searchParams)).toEqual({
        limit: String(EVENT_LIMIT),
      });
    });

    it("returns events without PostHog's $-prefixed properties", async () => {
      const { fetch } = fakeFetch({ body: { results: [submitted] } });
      const { isError, text } = await call(fetch, "get-events");
      expect(isError).toBe(false);
      expect(JSON.parse(text)).toEqual([
        {
          event: "request_submitted",
          distinctId: "visitor-1",
          timestamp: "2026-12-09T11:58:00.000Z",
          properties: { requestId: "REQ-7", team: "Finance" },
        },
      ]);
    });

    it("returns a tool error when PostHog refuses the request", async () => {
      const { fetch } = fakeFetch({
        status: 401,
        body: { detail: "bad key" },
      });
      const { isError, text } = await call(fetch, "get-events");
      expect(isError).toBe(true);
      expect(text).toContain("401");
    });

    it("refuses a time window longer than a year", async () => {
      const { fetch, calls } = fakeFetch();
      const { isError } = await call(fetch, "get-events", {
        minutes: MAX_MINUTES + 1,
      });
      expect(isError).toBe(true);
      expect(calls).toHaveLength(0);
    });
  });

  describe("get-event-definitions", () => {
    it("builds the definitions URL and returns name and last seen", async () => {
      const { fetch, calls } = fakeFetch({
        body: {
          results: [
            {
              id: "a",
              name: "request_submitted",
              last_seen_at: "2026-12-09T11:58:00.000Z",
              volume_30_day: 3,
            },
            { id: "b", name: "request_viewed", last_seen_at: null },
          ],
        },
      });
      const { text } = await call(fetch, "get-event-definitions");

      const { url, authorization } = calls[0];
      expect(`${url.origin}${url.pathname}`).toBe(
        `${PROJECT}/event_definitions/`,
      );
      expect(authorization).toBe("Bearer phx_test");
      expect(JSON.parse(text)).toEqual([
        { name: "request_submitted", lastSeenAt: "2026-12-09T11:58:00.000Z" },
        { name: "request_viewed", lastSeenAt: null },
      ]);
    });
  });

  describe("check-event-fired", () => {
    it("says yes with the count and latest time when the event fired", async () => {
      const { fetch, calls } = fakeFetch({
        body: {
          results: [
            submitted,
            { ...submitted, timestamp: "2026-12-09T11:55:00.000Z" },
          ],
        },
      });
      const { text } = await call(fetch, "check-event-fired", {
        event: "request_submitted",
        minutes: 5,
      });

      expect(calls[0].url.searchParams.get("event")).toBe("request_submitted");
      expect(calls[0].url.searchParams.get("after")).toBe(
        "2026-12-09T11:55:00.000Z",
      );
      expect(text).toBe(
        "Yes: request_submitted fired 2 times in the last 5 minutes, most recently at 2026-12-09T11:58:00.000Z.",
      );
    });

    it("says no, looking back 10 minutes by default", async () => {
      const { fetch, calls } = fakeFetch({ body: { results: [] } });
      const { text } = await call(fetch, "check-event-fired", {
        event: "request_viewed",
      });

      expect(calls[0].url.searchParams.get("after")).toBe(
        "2026-12-09T11:50:00.000Z",
      );
      expect(text).toBe(
        "No: request_viewed did not fire in the last 10 minutes.",
      );
    });
  });
});

describe("stripPostHogProperties", () => {
  it("keeps only properties without a $ prefix", () => {
    expect(stripPostHogProperties({ $os: "Mac", team: "IT" })).toEqual({
      team: "IT",
    });
    expect(stripPostHogProperties(undefined)).toEqual({});
  });
});
