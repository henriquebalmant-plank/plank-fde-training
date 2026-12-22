import { beforeEach, describe, expect, test, vi } from "vitest";

import { latestReport } from "@/lib/reports";
import { createRequest, listRequests } from "@/lib/requests";

import { investigateRequest, setStatus } from "./actions";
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
const { track } = vi.hoisted(() => ({ track: vi.fn() }));
vi.mock("@/lib/analytics", () => ({ track }));
// The agents have their own tests; here only what goes in and comes out.
const { investigate } = vi.hoisted(() => ({ investigate: vi.fn() }));
vi.mock("@/lib/investigate", () => ({ investigate }));
vi.mock("@/lib/chat", () => ({
  chatModel: (size = "default") => `${size} model`,
}));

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
  track.mockClear();
  investigate.mockReset();
});

describe("setStatus", () => {
  test("changes the stored status and refreshes the page", async () => {
    const id = await storedRequestId();

    await setStatus(id, "in_progress");

    const [request] = await listRequests();
    expect(request.status).toBe("in_progress");
    expect(refresh).toHaveBeenCalledOnce();
    expect(track).toHaveBeenCalledExactlyOnceWith("request_status_changed", {
      requestId: id,
      team: "operations",
      status: "in_progress",
    });
  });

  test("leaves the request unchanged when the status is invalid", async () => {
    const id = await storedRequestId();

    await setStatus(id, "archived");

    const [request] = await listRequests();
    expect(request.status).toBe("open");
    expect(refresh).not.toHaveBeenCalled();
    expect(track).not.toHaveBeenCalled();
  });

  test("shows not found for an unknown id", async () => {
    await expect(setStatus(crypto.randomUUID(), "done")).rejects.toThrow(
      "NEXT_NOT_FOUND",
    );

    expect(notFound).toHaveBeenCalledOnce();
    expect(refresh).not.toHaveBeenCalled();
  });
});

describe("investigateRequest", () => {
  const findings = [
    { fact: "A new one costs $1,200", source: "https://example.com" },
  ];

  test("files the report on the request and refreshes the page", async () => {
    const id = await storedRequestId();
    investigate.mockResolvedValue({
      report: "Replace it.",
      findings,
      total: 0.03,
    });

    await investigateRequest(id);

    const [question, models] = investigate.mock.calls[0];
    expect(question).toContain("New laptop");
    expect(question).toContain("My laptop no longer charges.");
    expect(models).toEqual({
      analyst: "default model",
      specialist: "small model",
    });
    expect(await latestReport(id)).toMatchObject({
      report: "Replace it.",
      findings,
      dollars: 0.03,
    });
    expect(track).toHaveBeenCalledExactlyOnceWith("request_investigated", {
      requestId: id,
      dollars: 0.03,
    });
    expect(refresh).toHaveBeenCalledOnce();
  });

  test("files nothing when the investigation fails", async () => {
    const id = await storedRequestId();
    investigate.mockRejectedValue(new Error("overloaded"));

    await expect(investigateRequest(id)).rejects.toThrow("overloaded");

    expect(await latestReport(id)).toBeUndefined();
    expect(track).not.toHaveBeenCalled();
    expect(refresh).not.toHaveBeenCalled();
  });

  test("shows not found for an unknown id, without a run", async () => {
    await expect(investigateRequest(crypto.randomUUID())).rejects.toThrow(
      "NEXT_NOT_FOUND",
    );

    expect(investigate).not.toHaveBeenCalled();
  });
});
