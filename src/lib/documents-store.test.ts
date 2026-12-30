import { MockLanguageModelV4 } from "ai/test";
import { beforeEach, describe, expect, test } from "vitest";

import { query } from "@/lib/db";
import { MAX_DOCUMENT_BYTES } from "@/lib/document-model";
import {
  fromUpload,
  ingest,
  listDocuments,
  saveDocument,
} from "@/lib/documents-store";
import { createRequest, listRequests } from "@/lib/requests";

const invoice = {
  vendor: "Acme Supplies Co.",
  vendorEmail: null,
  vendorPhone: null,
  number: "INV-4471",
  date: "2026-12-01",
  dueDate: "2026-12-31",
  currency: "USD",
  lines: [{ description: "Freight", quantity: 1, unitPrice: 180, amount: 180 }],
  subtotal: 1433.12,
  tax: 118.23,
  total: 1551.35,
  terms: null,
};
const scores = Object.keys(invoice).map((field) => ({
  field,
  score: field === "terms" ? 0.4 : 0.95,
}));

/** The classifier's reply. */
const KIND = {
  data: { type: "invoice" },
  confidence: [{ field: "type", score: 0.99 }],
};

/** A model that gives these replies, one per call. */
function replying(...replies: unknown[]) {
  return new MockLanguageModelV4({
    doGenerate: replies.map((reply) => ({
      content: [{ type: "text" as const, text: JSON.stringify(reply) }],
      finishReason: { unified: "stop" as const, raw: undefined },
      usage: {
        inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 },
        outputTokens: { total: 1, text: 1, reasoning: 0 },
      },
      warnings: [],
    })),
  });
}

const document = {
  type: "invoice" as const,
  data: invoice,
  name: "invoice-1.pdf",
  confidence: { vendor: 0.95, terms: 0.4 },
  review: ["terms"],
};

async function storedRequestId(): Promise<string> {
  const result = await createRequest({
    title: "Pay an invoice",
    details: "It is due soon.",
    team: "finance",
  });
  if (!result.success) throw new Error("setup failed");
  return result.request.id;
}

beforeEach(async () => {
  // Documents go with their requests.
  await query("delete from requests");
});

describe("ingest", () => {
  test("goes from the document to a request and its record", async () => {
    const model = replying(KIND, { data: invoice, confidence: scores });

    const { request, document: stored } = await ingest(
      { kind: "text", text: "Acme Supplies Co. invoice INV-4471" },
      "invoice-1.pdf",
      model,
    );

    expect(model.doGenerateCalls).toHaveLength(2);
    expect(request).toMatchObject({
      title: "Pay Acme Supplies Co. invoice INV-4471, USD 1,551.35",
      team: "finance",
      priority: "medium",
      status: "open",
    });
    expect(await listRequests()).toEqual([request]);
    expect(stored).toMatchObject({
      requestId: request.id,
      type: "invoice",
      name: "invoice-1.pdf",
      data: invoice,
      review: ["terms"],
    });
    expect(stored.confidence).toMatchObject({ vendor: 0.95, terms: 0.4 });
    expect(await listDocuments(request.id)).toEqual([stored]);
  });

  test("stores nothing when the document can't be read", async () => {
    const model = replying(KIND, {}, {}, {});

    await expect(
      ingest({ kind: "text", text: "Hello" }, "note.txt", model),
    ).rejects.toThrow();

    expect(await listRequests()).toEqual([]);
    expect(await query("select id from documents")).toEqual([]);
  });
});

describe("saveDocument and listDocuments", () => {
  test("keep objects and arrays, not strings", async () => {
    const id = await storedRequestId();

    const saved = await saveDocument(id, document);

    expect(saved).toMatchObject({ requestId: id, ...document });
    expect(saved.createdAt).toBeInstanceOf(Date);
    expect(
      await query(
        `select jsonb_typeof(data) as data, jsonb_typeof(confidence) as confidence,
           jsonb_typeof(review) as review from documents`,
      ),
    ).toEqual([{ data: "object", confidence: "object", review: "array" }]);
  });

  test("give the fields in the schema's order, which jsonb loses", async () => {
    const id = await storedRequestId();
    await saveDocument(id, document);

    const [row] = await query<{ data: object }>("select data from documents");
    expect(Object.keys(row.data)).not.toEqual(Object.keys(invoice));

    const [stored] = await listDocuments(id);
    expect(Object.keys(stored.data)).toEqual(Object.keys(invoice));
  });

  test("keep an empty review", async () => {
    const saved = await saveDocument(await storedRequestId(), {
      ...document,
      review: [],
    });

    expect(saved.review).toEqual([]);
  });

  test("flag an invoice over 5,000, unless it was checked", async () => {
    const id = await storedRequestId();
    const large = { ...document, data: { ...invoice, total: 7420 } };

    expect((await saveDocument(id, large)).review).toEqual(["terms", "total"]);
    const doubted = { ...large, review: ["total"] };
    expect((await saveDocument(id, doubted)).review).toEqual(["total"]);
    const approved = { ...large, review: [] };
    const saved = await saveDocument(id, approved, { checked: true });
    expect(saved.review).toEqual([]);
  });

  test("list only the request's own, newest first", async () => {
    const id = await storedRequestId();
    const first = await saveDocument(id, document);
    const second = await saveDocument(id, document);
    await saveDocument(await storedRequestId(), document);

    expect(await listDocuments(id)).toEqual([second, first]);
    expect(await listDocuments("no-such-id")).toEqual([]);
  });

  test("documents are deleted with their request", async () => {
    const id = await storedRequestId();
    await saveDocument(id, document);

    await query("delete from requests where id = $1", [id]);

    expect(await query("select id from documents")).toEqual([]);
  });
});

describe("fromUpload", () => {
  test("gives the file's bytes, type and name", async () => {
    const file = new File(["%PDF-1.7"], "invoice-1.pdf", {
      type: "application/pdf",
    });

    expect(await fromUpload(file)).toEqual({
      source: {
        kind: "file",
        data: new TextEncoder().encode("%PDF-1.7"),
        mediaType: "application/pdf",
      },
      name: "invoice-1.pdf",
    });
  });

  test.each([
    ["missing", null],
    ["missing", "text"],
    ["missing", new File([], "empty.pdf", { type: "application/pdf" })],
    ["type", new File(["MZ"], "setup.exe", { type: "application/x-msdos" })],
    [
      "size",
      new File([new Uint8Array(MAX_DOCUMENT_BYTES + 1)], "big.pdf", {
        type: "application/pdf",
      }),
    ],
  ])("refuses with %s before reading the bytes", async (refused, value) => {
    if (value instanceof File) {
      value.arrayBuffer = () => Promise.reject(new Error("read"));
    }
    expect(await fromUpload(value)).toEqual({ refused });
  });
});
