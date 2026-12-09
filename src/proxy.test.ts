import { NextRequest } from "next/server";
import {
  getRewrittenUrl,
  unstable_doesMiddlewareMatch,
} from "next/experimental/testing/server";
import { describe, expect, test } from "vitest";

import { config, proxy } from "./proxy";

const run = (path: string) =>
  proxy(new NextRequest(new URL(path, "http://localhost")));

describe("proxy", () => {
  test("runs only on request and policy detail paths", () => {
    const matches = (url: string) =>
      unstable_doesMiddlewareMatch({ config, nextConfig: {}, url });
    expect(matches("/requests/abc")).toBe(true);
    expect(matches("/requests")).toBe(false);
    expect(matches("/admin")).toBe(false);
    expect(matches("/policies/travel")).toBe(true);
    expect(matches("/policies")).toBe(false);
  });

  test("lets known policies through and answers 404 for any other slug", () => {
    expect(run("/policies/remote-work")).toBeUndefined();
    for (const path of ["/policies/nope", "/policies/..%2Fpackage"]) {
      const response = run(path);
      expect(response).toBeDefined();
      expect(getRewrittenUrl(response!)).toBe("http://localhost/404-not-found");
    }
  });

  test("lets well-formed ids and /requests/new through", () => {
    expect(
      run("/requests/3f2b8a3e-6a2f-4c1e-9b7d-2f5c8e1a4d6b"),
    ).toBeUndefined();
    expect(run("/requests/new")).toBeUndefined();
  });

  test("answers 404 for ids that cannot exist", () => {
    for (const path of ["/requests/not-a-uuid", "/requests/..%2Fpackage"]) {
      const response = run(path);
      expect(response).toBeDefined();
      expect(getRewrittenUrl(response!)).toBe("http://localhost/404-not-found");
    }
  });
});
