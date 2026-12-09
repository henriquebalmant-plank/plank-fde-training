import { NextRequest } from "next/server";
import {
  getRewrittenUrl,
  unstable_doesMiddlewareMatch,
} from "next/experimental/testing/server";
import { beforeEach, describe, expect, test } from "vitest";

import { query } from "@/lib/db";
import { createRequest } from "@/lib/requests";

import { config, proxy } from "./proxy";

const run = (path: string) =>
  proxy(new NextRequest(new URL(path, "http://localhost")));

// Runs against the in-memory database (DATABASE_URL=memory:// in vitest).
beforeEach(async () => {
  await query("delete from requests");
});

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

  test("lets known policies through and answers 404 for any other slug", async () => {
    expect(await run("/policies/remote-work")).toBeUndefined();
    for (const path of ["/policies/nope", "/policies/..%2Fpackage"]) {
      const response = await run(path);
      expect(response).toBeDefined();
      expect(getRewrittenUrl(response!)).toBe("http://localhost/404-not-found");
    }
  });

  test("lets stored requests and /requests/new through", async () => {
    const created = await createRequest({
      title: "New laptop",
      details: "My laptop no longer charges.",
      team: "operations",
    });
    if (!created.success) throw new Error("createRequest failed");

    expect(await run(`/requests/${created.request.id}`)).toBeUndefined();
    expect(await run("/requests/new")).toBeUndefined();
  });

  test("answers 404 for ids with no request, well-formed or not", async () => {
    for (const path of [
      "/requests/3f2b8a3e-6a2f-4c1e-9b7d-2f5c8e1a4d6b",
      "/requests/not-a-uuid",
      "/requests/..%2Fpackage",
    ]) {
      const response = await run(path);
      expect(response).toBeDefined();
      expect(getRewrittenUrl(response!)).toBe("http://localhost/404-not-found");
    }
  });
});
