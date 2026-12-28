import { afterEach, beforeAll, describe, expect, test, vi } from "vitest";

import * as db from "@/lib/db";

import { GET } from "./route";
import { HealthResponseSchema } from "./types";

// Runs against the in-memory database (DATABASE_URL=memory:// in vitest).

// connection() throws outside a Next.js request scope. These tests call the
// handler directly, so let it resolve at once.
vi.mock("next/server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/server")>()),
  connection: async () => {},
}));

// Keep the real query, but let a test make it fail.
vi.mock("@/lib/db", { spy: true });

// Starting the in-memory database can take longer than the route's 3 seconds
// on a busy machine, so start it before the first test.
beforeAll(async () => {
  await db.query("select 1");
}, 60_000);

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("GET /api/health", () => {
  test("answers 200 and reports the database when it answers", async () => {
    const response = await GET();

    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(HealthResponseSchema.parse(await response.json())).toEqual({
      status: "ok",
      database: "ok",
      commit: "local",
    });
  });

  test("answers 503 when the database is unreachable", async () => {
    vi.mocked(db.query).mockRejectedValueOnce(
      new Error("connect ECONNREFUSED"),
    );
    vi.spyOn(console, "error").mockImplementation(() => {});

    const response = await GET();

    expect(response.status).toBe(503);
    expect(HealthResponseSchema.parse(await response.json())).toMatchObject({
      status: "error",
      database: "unreachable",
    });
  });

  test("answers 503 when the database doesn't answer in time", async () => {
    vi.useFakeTimers();
    vi.mocked(db.query).mockReturnValueOnce(new Promise(() => {}));
    vi.spyOn(console, "error").mockImplementation(() => {});

    const pending = GET();
    await vi.advanceTimersByTimeAsync(3000);
    const response = await pending;

    expect(response.status).toBe(503);
    expect(HealthResponseSchema.parse(await response.json())).toMatchObject({
      status: "error",
      database: "unreachable",
    });
  });

  test("leaves no timer behind when the database answers", async () => {
    vi.useFakeTimers();
    vi.mocked(db.query).mockResolvedValueOnce([]);

    const response = await GET();

    expect(response.status).toBe(200);
    expect(vi.getTimerCount()).toBe(0);
  });
});
