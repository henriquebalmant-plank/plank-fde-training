import { NextRequest } from "next/server";
import {
  getRewrittenUrl,
  isRewrite,
  unstable_doesMiddlewareMatch,
} from "next/experimental/testing/server";
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  test,
  vi,
} from "vitest";

import { query } from "@/lib/db";
import { SESSION_COOKIE, startSession } from "@/lib/auth";
import { headersOf } from "@/lib/fixtures/signed-in";
import { PATH_HEADER } from "@/lib/next-path";
import { createRequest } from "@/lib/requests";

import { config, proxy } from "./proxy";

// Keep the real query, but let a test make it fail.
vi.mock("@/lib/db", { spy: true });

const VISITOR = "0b6c2f4e-5d1a-4c8e-9f3b-7a2d6e1c4b58";
const NOT_FOUND = "http://localhost/404-not-found";

const run = (path: string, headers?: HeadersInit) =>
  proxy(new NextRequest(new URL(path, "http://localhost"), { headers }));

let session: string;
beforeAll(async () => {
  const { authorization } = await headersOf("viewer");
  const key = authorization.replace("Bearer ", "");
  const started = await startSession(query, key);
  session = `${SESSION_COOKIE}=${started?.token}`;
});

/** Runs proxy for a signed-in browser that has its visitor cookie. */
const runKnown = (path: string) =>
  run(path, { cookie: `visitor=${VISITOR}; ${session}` });

async function storedRequestId(): Promise<string> {
  const created = await createRequest({
    title: "New laptop",
    details: "My laptop no longer charges.",
    team: "operations",
  });
  if (!created.success) throw new Error("createRequest failed");
  return created.request.id;
}

// Runs against the in-memory database (DATABASE_URL=memory:// in vitest).
beforeEach(async () => {
  await query("delete from requests");
});

afterEach(() => {
  vi.restoreAllMocks();
});

const UNKNOWN_ID = "3f2b8a3e-6a2f-4c1e-9b7d-2f5c8e1a4d6b";

function breakDatabase() {
  vi.mocked(query).mockRejectedValueOnce(new Error("connect ECONNREFUSED"));
  return vi.spyOn(console, "error").mockImplementation(() => {});
}

describe("proxy", () => {
  test("runs on every page but not on API routes, assets or the favicon", () => {
    const matches = (url: string) =>
      unstable_doesMiddlewareMatch({ config, nextConfig: {}, url });
    for (const path of [
      "/",
      "/requests",
      "/requests/new",
      "/requests/abc",
      "/policies/travel",
      "/admin",
      "/apiary",
    ]) {
      expect(matches(path)).toBe(true);
    }
    for (const path of [
      "/api",
      "/api/health",
      "/_next/static/chunks/app.js",
      "/icon.svg",
      "/robots.txt",
    ]) {
      expect(matches(path)).toBe(false);
    }
  });

  test("gives a new browser a random visitor id in an httpOnly cookie", async () => {
    const response = await run("/chat");

    const cookie = response.cookies.get("visitor");
    expect(cookie?.value).toMatch(/^[0-9a-f-]{36}$/);
    expect(cookie).toMatchObject({
      httpOnly: true,
      sameSite: "lax",
      path: "/",
      secure: false,
    });
    // The page rendering this same request sees the new id too.
    expect(response.headers.get("x-middleware-request-cookie")).toContain(
      `visitor=${cookie?.value}`,
    );
    const next = await run("/chat");
    expect(next.cookies.get("visitor")?.value).not.toBe(cookie?.value);
  });

  test("marks the cookie secure over https", async () => {
    const response = await proxy(
      new NextRequest(new URL("/chat", "https://workbot.example")),
    );
    expect(response.cookies.get("visitor")?.secure).toBe(true);
  });

  test.each([
    ["empty", "visitor="],
    ["not a UUID", "visitor=made-up; theme=dark"],
  ])("replaces a visitor cookie that is %s", async (_case, cookie) => {
    const response = await run("/chat", { cookie });

    const issued = response.cookies.get("visitor")?.value;
    expect(issued).toMatch(/^[0-9a-f-]{36}$/);
    // The forwarded request carries only the new id, and keeps other cookies.
    const forwarded = response.headers.get("x-middleware-request-cookie");
    expect(forwarded?.match(/visitor=/g)).toHaveLength(1);
    expect(forwarded).toContain(`visitor=${issued}`);
    if (cookie.includes("theme")) expect(forwarded).toContain("theme=dark");
  });

  test("keeps the visitor id a browser already has", async () => {
    const response = await runKnown("/requests");
    expect(response.cookies.get("visitor")).toBeUndefined();
    expect(response.headers.get("set-cookie")).toBeNull();
  });

  test("lets known policies through and answers 404 for any other slug", async () => {
    expect(isRewrite(await runKnown("/policies/remote-work"))).toBe(false);
    for (const path of ["/policies/nope", "/policies/..%2Fpackage"]) {
      expect(getRewrittenUrl(await runKnown(path))).toBe(NOT_FOUND);
    }
  });

  test("lets stored requests, /requests/new and other pages through", async () => {
    const id = await storedRequestId();
    for (const path of [
      `/requests/${id}`,
      "/requests/new",
      "/requests",
      "/requests/",
      "/policies",
      "/admin/settings",
      "/",
    ]) {
      expect(isRewrite(await runKnown(path))).toBe(false);
    }
  });

  test("answers 404 for ids with no request, well-formed or not, cookie or not", async () => {
    for (const path of [
      "/requests/3f2b8a3e-6a2f-4c1e-9b7d-2f5c8e1a4d6b",
      "/requests/not-a-uuid",
      "/requests/..%2Fpackage",
    ]) {
      expect(getRewrittenUrl(await runKnown(path))).toBe(NOT_FOUND);
    }
    const response = await run("/requests/not-a-uuid", { cookie: session });
    expect(getRewrittenUrl(response)).toBe(NOT_FOUND);
    expect(response.cookies.get("visitor")).toBeDefined();
  });

  test("lets a request page through when the database is unreachable", async () => {
    const error = breakDatabase();

    const response = await runKnown(`/requests/${UNKNOWN_ID}`);

    expect(isRewrite(response)).toBe(false);
    expect(error).toHaveBeenCalledTimes(1);
    expect(error.mock.calls.join()).not.toContain(VISITOR);
  });

  test("still gives a new browser its visitor id when the database is unreachable", async () => {
    breakDatabase();

    const response = await run(`/requests/${UNKNOWN_ID}`, { cookie: session });

    expect(response.cookies.get("visitor")?.value).toMatch(/^[0-9a-f-]{36}$/);
  });

  test.each([
    ["/requests", "/sign-in?next=%2Frequests"],
    [
      "/requests?team=it&status=open",
      "/sign-in?next=%2Frequests%3Fteam%3Dit%26status%3Dopen",
    ],
    ["/admin", "/sign-in?next=%2Fadmin"],
    ["/admin/tickets", "/sign-in?next=%2Fadmin%2Ftickets"],
    ["/dashboards", "/sign-in?next=%2Fdashboards"],
    ["/voice", "/sign-in?next=%2Fvoice"],
  ])("sends a stranger from %s to sign in", async (path, expected) => {
    const response = await run(path);

    expect(response.status).toBe(307);
    expect(response.headers.get("location")).toBe(
      `http://localhost${expected}`,
    );
    expect(response.cookies.get("visitor")).toBeDefined();
  });

  test.each([
    "/",
    "/chat",
    "/policies",
    "/settings",
    "/sign-in?next=%2Fadmin",
    "/administration",
  ])("lets a stranger open %s", async (path) => {
    expect((await run(path)).headers.get("location")).toBeNull();
  });

  test("lets a session cookie or a key through, for the page to check", async () => {
    for (const [name, value] of [
      ["cookie", `${SESSION_COOKIE}=made-up`],
      ["authorization", "Bearer made-up"],
    ]) {
      const response = await run("/admin", { [name]: value });
      expect(response.headers.get("location")).toBeNull();
    }
    for (const [name, value] of [
      ["cookie", `${SESSION_COOKIE}=`],
      ["authorization", "Basic c2FtOnNhbQ=="],
    ]) {
      const response = await run("/admin", { [name]: value });
      expect(response.headers.get("location")).toContain("/sign-in");
    }
  });

  test("tells a stranger the same for every request id", async () => {
    const id = await storedRequestId();
    const headers = { cookie: `${SESSION_COOKIE}=made-up` };

    for (const path of [`/requests/${id}`, `/requests/${UNKNOWN_ID}`]) {
      expect((await run(path)).headers.get("location")).toContain("/sign-in");
      const response = await run(path, headers);
      expect(isRewrite(response)).toBe(false);
      expect(response.status).toBe(200);
    }
  });

  test("lets an action's POST through, to answer for itself", async () => {
    const response = await proxy(
      new NextRequest("http://localhost/admin/tickets", { method: "POST" }),
    );
    expect(response.headers.get("location")).toBeNull();
  });

  test("tells the page its own path, whatever the browser claims", async () => {
    const response = await run("/requests?team=it", {
      cookie: session,
      [PATH_HEADER]: "/elsewhere",
    });
    expect(response.headers.get(`x-middleware-request-${PATH_HEADER}`)).toBe(
      "/requests?team=it",
    );
  });
});
