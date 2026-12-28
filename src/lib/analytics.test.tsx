import { inspect } from "node:util";
import { notFound } from "next/navigation";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

const { posthog, after, cookieStore, requestHeaders } = vi.hoisted(() => ({
  posthog: { key: undefined as string | undefined, host: "https://ph.test" },
  // Collects the after() callbacks so a test can run them when it chooses.
  after: vi.fn<(callback: () => Promise<void>) => void>(),
  cookieStore: { get: vi.fn() },
  requestHeaders: { current: new Headers() },
}));
vi.mock("@/lib/config", () => ({ config: { posthog } }));
vi.mock("next/server", () => ({ after }));
vi.mock("next/headers", () => ({
  cookies: async () => cookieStore,
  headers: async () => requestHeaders.current,
}));

import { Track, track } from "./analytics";

const VISITOR = "0b6c2f4e-5d1a-4c8e-9f3b-7a2d6e1c4b58";

const fetchMock = vi.fn<typeof fetch>();

/** Runs every callback track() scheduled with after(). */
async function flushAfter() {
  for (const [callback] of after.mock.calls) await callback();
}

beforeEach(() => {
  posthog.key = "phc_test";
  after.mockReset();
  cookieStore.get.mockReset();
  cookieStore.get.mockReturnValue({ value: VISITOR });
  requestHeaders.current = new Headers();
  fetchMock.mockReset();
  fetchMock.mockResolvedValue(new Response("{}"));
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("track", () => {
  test("posts the event to PostHog after the response, keyed by visitor", async () => {
    await track("request_viewed", { requestId: "r-1", team: "operations" });

    // Nothing is sent while the response is still being made.
    expect(fetchMock).not.toHaveBeenCalled();
    await flushAfter();

    expect(fetchMock).toHaveBeenCalledOnce();
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("https://ph.test/i/v0/e/");
    expect(init?.method).toBe("POST");
    const body = JSON.parse(String(init?.body));
    expect(body).toEqual({
      api_key: "phc_test",
      event: "request_viewed",
      distinct_id: VISITOR,
      properties: {
        requestId: "r-1",
        team: "operations",
        $process_person_profile: false,
      },
      timestamp: expect.any(String),
    });
    expect(cookieStore.get).toHaveBeenCalledWith("visitor");
    // A slow PostHog is cut off rather than keeping the function running.
    expect(init?.signal).toBeInstanceOf(AbortSignal);
  });

  test("sends nothing and reads no cookie when no PostHog key is set", async () => {
    posthog.key = undefined;

    await track("request_submitted", { requestId: "r-1" });

    expect(after).not.toHaveBeenCalled();
    expect(cookieStore.get).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  test.each([
    ["missing", undefined],
    ["not a UUID", { value: "x".repeat(4000) }],
  ])(
    "counts the event under a fresh id when the cookie is %s",
    async (_case, cookie) => {
      cookieStore.get.mockReturnValue(cookie);

      await track("request_form_viewed");
      await flushAfter();

      const body = JSON.parse(String(fetchMock.mock.calls[0][1]?.body));
      expect(body.distinct_id).toMatch(/^[0-9a-f-]{36}$/);
      expect(body.distinct_id).not.toBe(cookie?.value);
    },
  );

  test("logs instead of throwing when PostHog cannot be reached", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    fetchMock.mockRejectedValue(new Error("offline"));

    await track("request_viewed", { requestId: "r-1" });
    await expect(flushAfter()).resolves.toBeUndefined();

    expect(error).toHaveBeenCalledOnce();
    error.mockRestore();
  });

  test("logs the status when PostHog refuses the event", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    fetchMock.mockResolvedValue(new Response("{}", { status: 401 }));

    await track("request_viewed", { requestId: "r-1" });
    await expect(flushAfter()).resolves.toBeUndefined();

    expect(error).toHaveBeenCalledOnce();
    expect(error.mock.calls[0].join(" ")).toContain("HTTP 401");
    error.mockRestore();
  });

  test("logs neither the key nor the event's properties", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    // A refusal that repeats what was sent, so logging its body would show.
    fetchMock.mockImplementation(
      async (_url, init) => new Response(String(init?.body), { status: 401 }),
    );

    await track("request_viewed", { requestId: "r-secret-1" });
    await flushAfter();

    expect(error).toHaveBeenCalledOnce();
    // inspect() reads inside objects, which String() shows as [object Object].
    const logged = inspect(error.mock.calls, { depth: null });
    expect(logged).not.toContain("phc_test");
    expect(logged).not.toContain("r-secret-1");
    error.mockRestore();
  });
});

test("logs instead of throwing when the visitor id cannot be read", async () => {
  const error = vi.spyOn(console, "error").mockImplementation(() => {});
  cookieStore.get.mockImplementation(() => {
    throw new Error("no request scope");
  });

  await expect(track("request_submitted")).resolves.toBeUndefined();

  expect(after).not.toHaveBeenCalled();
  expect(error).toHaveBeenCalledOnce();
  error.mockRestore();
});

test("lets Next.js's own errors through", async () => {
  // The real error notFound() throws, which unstable_rethrow recognises.
  let thrown: unknown;
  try {
    notFound();
  } catch (error) {
    thrown = error;
  }
  cookieStore.get.mockImplementation(() => {
    throw thrown;
  });

  await expect(track("request_viewed")).rejects.toBe(thrown);

  expect(after).not.toHaveBeenCalled();
});

describe("Track", () => {
  test("tracks the event and renders nothing", async () => {
    const element = await Track({ event: "request_form_viewed" });
    await flushAfter();

    expect(element).toBeNull();
    const body = JSON.parse(String(fetchMock.mock.calls[0][1]?.body));
    expect(body.event).toBe("request_form_viewed");
  });

  test.each([
    ["with JavaScript (Next-Action header)", { "next-action": "abc123" }],
    [
      "without JavaScript (form post)",
      { "content-type": "multipart/form-data; boundary=x" },
    ],
  ])(
    "does not count the page rendered for a Server Action %s",
    async (_case, init) => {
      requestHeaders.current = new Headers(init);

      const element = await Track({ event: "request_viewed" });

      expect(element).toBeNull();
      expect(after).not.toHaveBeenCalled();
    },
  );
});
