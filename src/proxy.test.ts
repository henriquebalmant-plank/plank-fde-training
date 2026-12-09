import { NextRequest } from "next/server";
import {
  getRewrittenUrl,
  isRewrite,
  unstable_doesMiddlewareMatch,
} from "next/experimental/testing/server";
import { describe, expect, test } from "vitest";

import { config, proxy } from "./proxy";

const VISITOR = "0b6c2f4e-5d1a-4c8e-9f3b-7a2d6e1c4b58";

const run = (path: string, headers?: HeadersInit) =>
  proxy(new NextRequest(new URL(path, "http://localhost"), { headers }));

/** Runs proxy for a browser that already has its visitor cookie. */
const runKnown = (path: string) => run(path, { cookie: `visitor=${VISITOR}` });

describe("proxy", () => {
  test("runs on every page but not on API routes, assets or the favicon", () => {
    const matches = (url: string) =>
      unstable_doesMiddlewareMatch({ config, nextConfig: {}, url });
    for (const path of [
      "/",
      "/requests",
      "/requests/new",
      "/admin",
      "/apiary",
    ]) {
      expect(matches(path)).toBe(true);
    }
    expect(matches("/policies/travel")).toBe(true);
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

  test("gives a new browser a random visitor id in an httpOnly cookie", () => {
    const response = run("/requests/new");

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
    expect(run("/requests/new").cookies.get("visitor")?.value).not.toBe(
      cookie?.value,
    );
  });

  test("marks the cookie secure over https", () => {
    const response = proxy(
      new NextRequest(new URL("/requests", "https://workbot.example")),
    );
    expect(response.cookies.get("visitor")?.secure).toBe(true);
  });

  test.each([
    ["empty", "visitor="],
    ["not a UUID", "visitor=made-up; theme=dark"],
  ])("replaces a visitor cookie that is %s", (_case, cookie) => {
    const response = run("/requests", { cookie });

    const issued = response.cookies.get("visitor")?.value;
    expect(issued).toMatch(/^[0-9a-f-]{36}$/);
    // The forwarded request carries only the new id, and keeps other cookies.
    const forwarded = response.headers.get("x-middleware-request-cookie");
    expect(forwarded?.match(/visitor=/g)).toHaveLength(1);
    expect(forwarded).toContain(`visitor=${issued}`);
    if (cookie.includes("theme")) expect(forwarded).toContain("theme=dark");
  });

  test("keeps the visitor id a browser already has", () => {
    const response = runKnown("/requests");
    expect(response.cookies.get("visitor")).toBeUndefined();
    expect(response.headers.get("set-cookie")).toBeNull();
  });

  test("lets known policies through and answers 404 for any other slug", () => {
    expect(isRewrite(runKnown("/policies/remote-work"))).toBe(false);
    for (const path of ["/policies/nope", "/policies/..%2Fpackage"]) {
      expect(getRewrittenUrl(runKnown(path))).toBe(
        "http://localhost/404-not-found",
      );
    }
  });

  test("lets well-formed ids, /requests/new and other pages through", () => {
    for (const path of [
      "/requests/3f2b8a3e-6a2f-4c1e-9b7d-2f5c8e1a4d6b",
      "/requests/new",
      "/requests",
      "/policies",
      "/admin/settings",
      "/",
    ]) {
      expect(isRewrite(runKnown(path))).toBe(false);
    }
  });

  test("answers 404 for ids that cannot exist, cookie or not", () => {
    for (const path of ["/requests/not-a-uuid", "/requests/..%2Fpackage"]) {
      expect(getRewrittenUrl(runKnown(path))).toBe(
        "http://localhost/404-not-found",
      );
    }
    const response = run("/requests/not-a-uuid");
    expect(getRewrittenUrl(response)).toBe("http://localhost/404-not-found");
    expect(response.cookies.get("visitor")).toBeDefined();
  });
});
