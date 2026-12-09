import { beforeEach, describe, expect, test, vi } from "vitest";

import { createRequest, listRequests } from "@/lib/requests";

import { setStatus } from "./actions";
import { query } from "@/lib/db";

// Keep the rest of next/cache (requests.ts uses io) and mock only refresh.
const { refresh, notFound } = vi.hoisted(() => ({
  refresh: vi.fn(),
  // The real notFound throws a NEXT_HTTP_ERROR_FALLBACK error; so does this.
  notFound: vi.fn(() => {
    throw new Error("NEXT_NOT_FOUND");
  }),
}));
vi.mock("next/cache", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/cache")>()),
  refresh,
}));
vi.mock("next/navigation", () => ({ notFound }));

async function storedRequestId(): Promise<string> {
  const result = await createRequest({
    title: "New laptop",
    details: "My laptop no longer charges.",
    team: "operations",
  });
  if (!result.success) throw new Error("setup failed");
  return result.request.id;
}

beforeEach(async () => {
  // Start every test with an empty table.
  await query("delete from requests");
  refresh.mockClear();
  notFound.mockClear();
});

describe("setStatus", () => {
  test("changes the stored status and refreshes the page", async () => {
    const id = await storedRequestId();

    await setStatus(id, "in_progress");

    const [request] = await listRequests();
    expect(request.status).toBe("in_progress");
    expect(refresh).toHaveBeenCalledOnce();
  });

  test("leaves the request unchanged when the status is invalid", async () => {
    const id = await storedRequestId();

    await setStatus(id, "archived");

    const [request] = await listRequests();
    expect(request.status).toBe("open");
    expect(refresh).not.toHaveBeenCalled();
  });

  test("shows not found for an unknown id", async () => {
    await expect(setStatus(crypto.randomUUID(), "done")).rejects.toThrow(
      "NEXT_NOT_FOUND",
    );

    expect(notFound).toHaveBeenCalledOnce();
    expect(refresh).not.toHaveBeenCalled();
  });
});
