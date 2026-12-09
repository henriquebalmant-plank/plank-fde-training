import { beforeEach, describe, expect, test, vi } from "vitest";

import { listRequests } from "@/lib/requests";

import { submitRequest } from "./actions";
import { query } from "@/lib/db";

// The real redirect throws a NEXT_REDIRECT error to stop the action; the mock
// throws too, so code after redirect() still never runs.
const { redirect } = vi.hoisted(() => ({
  redirect: vi.fn((url: string) => {
    throw new Error(`NEXT_REDIRECT ${url}`);
  }),
}));
vi.mock("next/navigation", () => ({ redirect }));
const { track } = vi.hoisted(() => ({ track: vi.fn() }));
vi.mock("@/lib/analytics", () => ({ track }));

function formData(fields: Record<string, string>): FormData {
  const data = new FormData();
  for (const [name, value] of Object.entries(fields)) data.append(name, value);
  return data;
}

beforeEach(async () => {
  // Start every test with an empty table.
  await query("delete from requests");
  redirect.mockClear();
  track.mockClear();
});

describe("submitRequest", () => {
  test("returns each invalid field's errors and keeps what was submitted", async () => {
    const submitted = {
      title: "  ",
      details: "My laptop no longer charges.",
      team: "",
      priority: "high",
    };

    const state = await submitRequest({}, formData(submitted));

    expect(state.errors?.title).toEqual(["Enter a title."]);
    expect(state.errors?.team).toEqual(["Choose a team."]);
    expect(state.errors?.details).toBeUndefined();
    expect(state.values).toEqual(submitted);
    expect(redirect).not.toHaveBeenCalled();
    expect(await listRequests()).toEqual([]);
    expect(track).not.toHaveBeenCalled();
  });

  test("stores a valid request and redirects to the list", async () => {
    await expect(
      submitRequest(
        {},
        formData({
          title: "New laptop",
          details: "My laptop no longer charges.",
          team: "operations",
          priority: "",
        }),
      ),
    ).rejects.toThrow("NEXT_REDIRECT /requests");

    expect(redirect).toHaveBeenCalledWith("/requests");
    const [request] = await listRequests();
    expect(request).toMatchObject({
      title: "New laptop",
      team: "operations",
      // An empty priority falls back to the default.
      priority: "medium",
      status: "open",
    });
    // Ids and enum values only: the title and details stay out of analytics.
    expect(track).toHaveBeenCalledExactlyOnceWith("request_submitted", {
      requestId: request.id,
      team: "operations",
      priority: "medium",
    });
  });
});
