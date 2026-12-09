import { afterEach, describe, expect, test, vi } from "vitest";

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

afterEach(() => {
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
});
