import { beforeEach, describe, expect, it, vi } from "vitest";

import { query } from "@/lib/db";

const { postgres } = vi.hoisted(() => ({ postgres: vi.fn() }));

vi.mock("postgres", () => ({ default: postgres }));
vi.mock("@/lib/config", () => ({
  config: { databaseUrl: "postgres://fake/workbot", customer: "acme" },
}));

// What the check of the session expects, so every query succeeds with it.
const ROWS = [{ role: "workbot_app", tenant: "acme" }];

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

  it("starts its connections as the app's role, for the tenant", async () => {
    await query("select 1");

    const [owner, app] = postgres.mock.calls.map(([, options]) => options);
    expect(owner.connection).toBeUndefined();
    expect(app.connection).toEqual({
      options: "-c role=workbot_app -c app.tenant=acme",
    });
  });

  it.each([
    ["role", { role: "neondb_owner", tenant: "acme" }],
    ["tenant", { role: "workbot_app", tenant: null }],
  ])("refuses to serve with the wrong %s", async (_what, session) => {
    client.unsafe.mockResolvedValue([session]);

    await expect(query("select 'mine'")).rejects.toThrow(
      "DATABASE_URL_UNPOOLED",
    );
    // The owner's connection, then the one that was refused.
    expect(client.end).toHaveBeenCalledTimes(2);
    const sent = client.unsafe.mock.calls.map(([text]) => text);
    expect(sent).not.toContain("select 'mine'");
  });

  it("opens one client for queries at the same moment", async () => {
    await Promise.all([query("select 1"), query("select 2")]);

    // After the owner's, which ran the schema and closed.
    expect(postgres).toHaveBeenCalledTimes(2);
    expect(client.end).toHaveBeenCalledTimes(1);
  });
});
