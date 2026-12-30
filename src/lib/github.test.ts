import { afterEach, describe, expect, test, vi } from "vitest";

import { githubConnect, githubEnabled, GITHUB_MCP_URL } from "./github";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("githubEnabled", () => {
  test("needs a token and a repository", () => {
    expect(githubEnabled({ token: "t", repo: "acme/desk" })).toBe(true);
    expect(githubEnabled({ token: "t" })).toBe(false);
    expect(githubEnabled({ repo: "acme/desk" })).toBe(false);
    expect(githubEnabled({})).toBe(false);
  });
});

describe("githubConnect", () => {
  test("sends the token and asks for the issue tools only; a refused token throws", async () => {
    const fetch = vi.fn<typeof globalThis.fetch>(
      async () => new Response("unauthorized", { status: 401 }),
    );
    vi.stubGlobal("fetch", fetch);

    const connect = githubConnect({ token: "bad", repo: "acme/desk" });
    await expect(connect()).rejects.toThrow(/unauthorized/i);

    const [url, init] = fetch.mock.calls[0];
    expect(String(url)).toBe(GITHUB_MCP_URL);
    const headers = new Headers(init?.headers);
    expect(headers.get("authorization")).toBe("Bearer bad");
    expect(headers.get("x-mcp-toolsets")).toBe("issues");
  });
});
