import { beforeAll, beforeEach, describe, expect, test, vi } from "vitest";

import { track } from "@/lib/analytics";
import { fromUpload, ingest } from "@/lib/documents-store";
import { headersOf } from "@/lib/fixtures/signed-in";
import { modelCall, takeTraces } from "@/lib/fixtures/traces";
import { modelFor } from "@/lib/models";
import type { WorkRequest } from "@/lib/request-model";

import { maxDuration, POST } from "./route";
import { CreatedResponseSchema, ErrorResponseSchema, MAX_TEXT } from "./types";

// ingest has its own tests, down to the row. Here it answers at once.
vi.mock("@/lib/documents-store", async (original) => ({
  ...(await original<typeof import("@/lib/documents-store")>()),
  ingest: vi.fn(),
}));
vi.mock("@/lib/models", () => ({ modelFor: vi.fn(() => "the small model") }));
vi.mock("@/lib/analytics", () => ({ track: vi.fn() }));

const MB = 1024 * 1024;

const request: WorkRequest = {
  id: "6f1c1a52-4c1e-4f7e-9d4a-2b8e1c3d5f60",
  title: "Order 2210 arrived damaged",
  details: "Email, read as: complaint",
  team: "operations",
  priority: "high",
  status: "open",
  createdAt: "2026-12-22T15:30:00.000Z",
};
const document = {
  id: "1",
  requestId: request.id,
  type: "email" as const,
  name: "Pasted text",
  data: {
    from: "Dana Reyes",
    to: null,
    subject: "Order 2210 arrived damaged",
    intent: "complaint" as const,
    actions: [],
    urgency: "high" as const,
  },
  confidence: { from: 0.5 },
  review: ["from"],
  createdAt: new Date("2026-12-22T15:30:01.000Z"),
};

/** The headers of a program that may call this. */
let signedIn: Record<string, string>;
beforeAll(async () => {
  signedIn = await headersOf("agent");
});

function post(body: BodyInit, headers: Record<string, string> = {}) {
  return POST(
    new Request("http://localhost/api/documents", {
      method: "POST",
      headers: { ...signedIn, ...headers },
      body,
    }),
  );
}

const postJson = (body: unknown) =>
  post(JSON.stringify(body), { "Content-Type": "application/json" });

function form(file?: File): FormData {
  const data = new FormData();
  if (file) data.append("document", file);
  return data;
}

const pdf = (size: number) =>
  new File([new Uint8Array(size)], "invoice-1.pdf", {
    type: "application/pdf",
  });

/** Checks the status, and that nothing was read or filed. */
async function refused(response: Response, status: number) {
  expect(response.status).toBe(status);
  expect(ingest).not.toHaveBeenCalled();
  expect(track).not.toHaveBeenCalled();
  return ErrorResponseSchema.parse(await response.json());
}

beforeEach(() => {
  vi.mocked(track).mockReset();
  vi.mocked(ingest).mockReset().mockResolvedValue({ request, document });
});

describe("POST /api/documents", () => {
  test("records its model calls under api", async () => {
    vi.mocked(ingest).mockImplementation(async () => {
      await modelCall();
      return { request, document };
    });
    await postJson({ text: "Our order arrived damaged." });
    expect(await takeTraces()).toEqual([
      { caller: "api", name: "documents", prompt: null },
    ]);
  });

  test("files text and answers with the request and the document", async () => {
    const response = await postJson({ text: "  Our order arrived damaged. " });

    expect(response.status).toBe(201);
    const body = CreatedResponseSchema.parse(await response.json());
    expect(body.request).toEqual(request);
    expect(body.document).toEqual({
      ...document,
      createdAt: "2026-12-22T15:30:01.000Z",
    });
    expect(ingest).toHaveBeenCalledExactlyOnceWith(
      { kind: "text", text: "Our order arrived damaged." },
      "Pasted text",
      "the small model",
    );
    expect(modelFor).toHaveBeenCalledWith("extract");
    // Ids, enum values and numbers only: nothing the document says.
    expect(track).toHaveBeenCalledExactlyOnceWith("request_submitted", {
      requestId: request.id,
      team: "operations",
      priority: "high",
      channel: "api",
      document: "email",
      toReview: 1,
    });
  });

  test("files a public URL", async () => {
    // An IP address, so the check needs no DNS.
    const url = "https://93.184.215.14/invoice";
    expect((await postJson({ url })).status).toBe(201);
    expect(ingest).toHaveBeenCalledExactlyOnceWith(
      { kind: "url", url },
      url,
      "the small model",
    );
  });

  test("files an uploaded file of up to 4 MB", async () => {
    const file = pdf(4 * MB);
    expect((await post(form(file))).status).toBe(201);
    const upload = await fromUpload(file);
    if ("refused" in upload) throw new Error("setup failed");
    const [source, name] = vi.mocked(ingest).mock.calls[0];
    expect(name).toBe("invoice-1.pdf");
    expect(source).toMatchObject({ mediaType: "application/pdf" });
    expect(source.kind === "file" && source.data.byteLength).toBe(4 * MB);
  });

  test.each([
    ["neither text nor url", {}, "Give either text or url."],
    ["both", { text: "Hi", url: "https://example.com" }, "Give either"],
    ["not an object", [], "expected object"],
  ])("rejects %s", async (_, body, message) => {
    const { error } = await refused(await postJson(body), 400);
    expect(error).toContain(message);
  });

  test.each([
    ["text", { text: "   " }],
    ["text", { text: "x".repeat(MAX_TEXT + 1) }],
    ["url", { url: "not a url" }],
    ["url", { url: "ftp://93.184.215.14/invoice" }],
    ["url", { url: "http://127.0.0.1/invoice" }],
    ["url", { url: "http://169.254.169.254/latest/meta-data" }],
  ])("rejects a bad %s, naming the field", async (field, body) => {
    const { error, fieldErrors } = await refused(await postJson(body), 400);
    expect(error).toBe("Invalid document.");
    expect(fieldErrors?.[field]).toHaveLength(1);
  });

  test("rejects a body that is not JSON", async () => {
    const { error } = await refused(await post("text=hello"), 400);
    expect(error).toBe("Body must be JSON.");
  });

  test("rejects a form without a file, or with another type of file", async () => {
    const missing = await refused(await post(form()), 400);
    expect(missing.error).toContain("Attach a file");

    const text = new File(["Hello"], "note.txt", { type: "text/plain" });
    const { error } = await refused(await post(form(text)), 400);
    expect(error).toContain("PDF, PNG, JPEG or WebP");
  });

  test("rejects a form it can't parse", async () => {
    const headers = { "Content-Type": "multipart/form-data; boundary=x" };
    const { error } = await refused(await post("nonsense", headers), 400);
    expect(error).toBe("Body must be valid form data.");
  });

  test("rejects a file over 4 MB, just over and far over", async () => {
    await refused(await post(form(pdf(4 * MB + 1))), 413);
    const { error } = await refused(await post(form(pdf(5 * MB))), 413);
    expect(error).toMatch(/4 MB/);
  });

  test("rejects a JSON body over 128 KB", async () => {
    const { error } = await refused(
      await postJson({ text: "x".repeat(129 * 1024) }),
      413,
    );
    expect(error).toMatch(/128 KB/);
  });

  test("goes by Content-Length before it reads the body", async () => {
    const pull = vi.fn();
    const oversized = new Request("http://localhost/api/documents", {
      method: "POST",
      headers: {
        ...signedIn,
        "Content-Type": "multipart/form-data; boundary=x",
        "Content-Length": String(5 * MB),
      },
      body: new ReadableStream({ pull }, { highWaterMark: 0 }),
      ...{ duplex: "half" },
    });
    await refused(await POST(oversized), 413);
    expect(pull).not.toHaveBeenCalled();

    const response = await post("{}", { "Content-Length": "abc" });
    expect((await refused(response, 400)).error).toBe(
      "Invalid Content-Length.",
    );
  });

  test("has time for the model calls", () => {
    expect(maxDuration).toBe(120);
  });
});
