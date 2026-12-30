import { beforeEach, describe, expect, test, vi } from "vitest";

import { ingest } from "@/lib/documents-store";
import { signInAs } from "@/lib/fixtures/signed-in";
import { modelCall, takeTraces } from "@/lib/fixtures/traces";
import { listRequests } from "@/lib/requests";

import { submitDocument, submitRequest } from "./actions";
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
vi.mock("@/lib/models", () => ({
  modelFor: (task: string) => `${task} model`,
}));
const request = vi.hoisted(() => ({
  visitor: undefined as string | undefined,
}));
vi.mock("next/headers", async () => ({
  ...(await import("@/lib/fixtures/signed-in")).nextHeaders,
  cookies: async () => ({
    get: () => request.visitor && { value: request.visitor },
  }),
}));
// ingest has its own tests, down to the row.
vi.mock("@/lib/documents-store", async (original) => ({
  ...(await original<typeof import("@/lib/documents-store")>()),
  ingest: vi.fn(),
}));

function formData(fields: Record<string, string>): FormData {
  const data = new FormData();
  for (const [name, value] of Object.entries(fields)) data.append(name, value);
  return data;
}

beforeEach(async () => {
  await signInAs("agent");
  // Start every test with an empty table.
  await query("delete from requests");
  redirect.mockClear();
  track.mockClear();
  vi.mocked(ingest).mockReset();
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

describe("submitDocument", () => {
  const upload = (file: File) => {
    const data = new FormData();
    data.append("document", file);
    return data;
  };

  test("files the document and opens its request", async () => {
    vi.mocked(ingest).mockResolvedValue({
      request: { id: "request-1", team: "finance", priority: "medium" },
      document: { type: "invoice", review: ["terms"] },
    } as Awaited<ReturnType<typeof ingest>>);
    const file = new File(["%PDF-1.7"], "invoice-1.pdf", {
      type: "application/pdf",
    });

    await expect(submitDocument(upload(file))).rejects.toThrow(
      "NEXT_REDIRECT /requests/request-1",
    );

    expect(ingest).toHaveBeenCalledExactlyOnceWith(
      {
        kind: "file",
        data: new TextEncoder().encode("%PDF-1.7"),
        mediaType: "application/pdf",
      },
      "invoice-1.pdf",
      "extract model",
    );
    // The file's name stays out of analytics.
    expect(track).toHaveBeenCalledExactlyOnceWith("request_submitted", {
      requestId: "request-1",
      team: "finance",
      priority: "medium",
      channel: "document",
      document: "invoice",
      toReview: 1,
    });
  });

  test("ignores a file it can't read", async () => {
    await submitDocument(new FormData());
    await submitDocument(
      upload(new File(["Hello"], "note.txt", { type: "text/plain" })),
    );

    expect(ingest).not.toHaveBeenCalled();
    expect(redirect).not.toHaveBeenCalled();
  });
});

test.each([
  [
    "the visitor",
    "0b8f6f0e-6f3b-4a0e-9a53-0d1c0f6f2a11",
    "0b8f6f0e-6f3b-4a0e-9a53-0d1c0f6f2a11",
  ],
  ["anonymous without a cookie", undefined, "anonymous"],
])(
  "records an upload's model calls under %s",
  async (_who, visitor, caller) => {
    request.visitor = visitor;
    vi.mocked(ingest).mockImplementation(async () => {
      await modelCall();
      throw new Error("enough");
    });
    const data = new FormData();
    data.set(
      "document",
      new File(["%PDF"], "a.pdf", { type: "application/pdf" }),
    );

    await expect(submitDocument(data)).rejects.toThrow("enough");
    expect(await takeTraces()).toEqual([
      { caller, name: "documents", prompt: null },
    ]);
  },
);
