import { beforeEach, describe, expect, it, vi } from "vitest";

import { query } from "@/lib/db";

const { postgres } = vi.hoisted(() => ({ postgres: vi.fn() }));

vi.mock("postgres", () => ({ default: postgres }));
vi.mock("@/lib/config", () => ({
  config: { databaseUrl: "postgres://fake/workbot" },
}));

const ROWS = [{ n: 1 }];

/** A postgres.js client whose schema setup and queries succeed. */
function fakeClient() {
  return {
    begin: vi.fn().mockResolvedValue(undefined),
    unsafe: vi.fn().mockResolvedValue(ROWS),
    end: vi.fn().mockResolvedValue(undefined),
  };
}

describe("query", () => {
  let client: ReturnType<typeof fakeClient>;

  beforeEach(() => {
    delete (globalThis as { __workbotDb?: unknown }).__workbotDb;
    client = fakeClient();
    postgres.mockReset().mockReturnValue(client);
  });

  it("closes a connection whose setup failed", async () => {
    const error = new Error("setup failed");
    client.begin.mockRejectedValue(error);

    await expect(query("select 1")).rejects.toBe(error);
    expect(client.end).toHaveBeenCalledTimes(1);
  });

  it("throws the setup's error when closing fails too", async () => {
    const error = new Error("setup failed");
    client.begin.mockRejectedValue(error);
    client.end.mockRejectedValue(new Error("close failed"));

    await expect(query("select 1")).rejects.toBe(error);
  });

  it("tries again after a connection that failed", async () => {
    client.begin.mockRejectedValueOnce(new Error("connection refused"));

    await expect(query("select 1")).rejects.toThrow("connection refused");
    await expect(query("select 1")).resolves.toEqual(ROWS);
  });

  it("opens one connection for queries at the same moment", async () => {
    await Promise.all([query("select 1"), query("select 2")]);

    expect(postgres).toHaveBeenCalledTimes(1);
  });
});
