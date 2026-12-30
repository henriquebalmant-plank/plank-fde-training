import { InngestTestEngine, mockCtx } from "@inngest/test";
import { MockLanguageModelV4 } from "ai/test";
import { beforeEach, describe, expect, test, vi } from "vitest";

import { documentApproval } from "@/inngest/document-approval";
import { query } from "@/lib/db";
import { listDocuments } from "@/lib/documents-store";
import { takeTraces } from "@/lib/fixtures/traces";
import { getItem, receive } from "@/lib/inbox";
import { modelFor } from "@/lib/models";
import { listNotifications } from "@/lib/notify";
import { listRequests } from "@/lib/requests";
import { traced } from "@/lib/tracing";

vi.mock("@/lib/models", () => ({ modelFor: vi.fn() }));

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

/** Every field at 0.95, but for these. */
const scores = (low: Record<string, number> = {}): Record<string, number> => ({
  ...Object.fromEntries(Object.keys(invoice).map((field) => [field, 0.95])),
  ...low,
});

/** The two model steps, answered without a model. */
const read = (review: string[], record = invoice) => [
  { id: "classify", handler: () => "invoice" },
  {
    id: "extract",
    handler: () => ({
      record,
      confidence: scores(Object.fromEntries(review.map((f) => [f, 0.4]))),
      review,
    }),
  },
];

type Answer = {
  decision: "approved" | "rejected";
  corrections?: Record<string, unknown>;
} | null;

/** A run for this inbox row, with the model steps answered. */
const engine = (id: string, review: string[], record = invoice) =>
  new InngestTestEngine({
    function: documentApproval,
    events: [{ name: "document/received", data: { id } }],
    steps: read(review, record),
  });

/**
 * Runs to the end with the reviewer's answer, or null when none came. The
 * step tool itself is replaced: the engine validates the result of a mocked
 * waitForEvent before it has one.
 */
const answered = (
  id: string,
  review: string[],
  answer: Answer,
  record = invoice,
) =>
  engine(id, review, record).execute({
    transformCtx: (raw) => {
      const ctx = mockCtx(raw);
      const review = async () =>
        answer ? { name: "document/reviewed", data: { id, ...answer } } : null;
      ctx.step.waitForEvent = review as typeof ctx.step.waitForEvent;
      return ctx;
    },
  });

/** A model that gives these replies, one per call. */
const replying = (...replies: unknown[]) =>
  new MockLanguageModelV4({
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

const asScores = (byField: Record<string, number>) =>
  Object.entries(byField).map(([field, score]) => ({ field, score }));

const BYTES = new TextEncoder().encode("%PDF-1.7 made up");

let id: string;

beforeEach(async () => {
  vi.mocked(modelFor).mockReset();
  await query("delete from inbox");
  await query("delete from notifications");
  await query("delete from requests");
  ({ id } = await receive({
    name: "invoice-1.pdf",
    mediaType: "application/pdf",
    data: BYTES,
  }));
});

describe("document-approval", () => {
  test("files a confident extraction and tells the uploader", async () => {
    const { result, error } = await engine(id, []).execute();
    expect(error).toBeUndefined();

    const [request, ...others] = await listRequests();
    expect(others).toEqual([]);
    expect(request).toMatchObject({
      title: "Pay Acme Supplies Co. invoice INV-4471, USD 1,551.35",
      team: "finance",
    });
    expect(result).toEqual({ status: "stored", requestId: request.id });
    expect(await getItem(id)).toMatchObject({
      status: "stored",
      record: invoice,
      review: [],
      requestId: request.id,
    });
    expect(await listDocuments(request.id)).toMatchObject([
      { type: "invoice", name: "invoice-1.pdf", data: invoice, review: [] },
    ]);
    expect(await listNotifications()).toMatchObject([
      {
        recipient: "uploader",
        message: `Filed with finance: ${request.title}`,
        link: `/requests/${request.id}`,
      },
    ]);
  });

  test("waits for a review of a doubtful extraction, then files the corrections", async () => {
    const paused = await engine(id, ["total"]).executeStep("review");
    expect(paused.ctx.step.waitForEvent).toHaveBeenCalledWith(
      "review",
      expect.objectContaining({ match: "data.id", timeout: "3d" }),
    );
    expect(await listRequests()).toEqual([]);
    expect(await getItem(id)).toMatchObject({ status: "awaiting_review" });
    expect(await listNotifications()).toMatchObject([
      {
        recipient: "reviewers",
        message: "Invoice to review. Check total.",
        link: "/admin/inbox",
      },
    ]);

    const { error } = await answered(id, ["total"], {
      decision: "approved",
      corrections: { total: 1600 },
    });
    expect(error).toBeUndefined();
    const [request] = await listRequests();
    expect(request.title).toContain("USD 1,600.00");
    const corrected = { ...invoice, total: 1600 };
    expect(await getItem(id)).toMatchObject({
      status: "stored",
      record: corrected,
      review: [],
      requestId: request.id,
    });
    expect(await listDocuments(request.id)).toMatchObject([
      { data: corrected, review: [] },
    ]);
  });

  test("holds an invoice over 5,000 for a person, and flags it once", async () => {
    // The model was sure of every field.
    const large = { ...invoice, total: 7420 };
    const paused = await engine(id, [], large).executeStep("review");
    expect(paused.ctx.step.waitForEvent).toHaveBeenCalled();
    expect(await listRequests()).toEqual([]);
    expect(await getItem(id)).toMatchObject({
      status: "awaiting_review",
      review: ["total"],
    });
    expect(await listNotifications()).toMatchObject([
      { recipient: "reviewers", message: "Invoice to review. Check total." },
    ]);

    const { error } = await answered(id, [], { decision: "approved" }, large);
    expect(error).toBeUndefined();
    const [request] = await listRequests();
    expect(await getItem(id)).toMatchObject({ status: "stored", review: [] });
    expect(await listDocuments(request.id)).toMatchObject([
      { data: large, review: [] },
    ]);
  });

  test("ends without a request on a rejection and on a timeout", async () => {
    const rejected = await answered(id, ["total"], { decision: "rejected" });
    expect(rejected.result).toEqual({ status: "rejected" });
    expect(await getItem(id)).toMatchObject({ status: "rejected" });

    const expired = await answered(id, ["total"], null);
    expect(expired.result).toEqual({ status: "expired" });
    expect(await getItem(id)).toMatchObject({ status: "expired" });

    expect(await listRequests()).toEqual([]);
  });

  test("reads the document with the model and keeps what it found", async () => {
    const model = replying(
      {
        data: { type: "invoice" },
        confidence: [{ field: "type", score: 0.99 }],
      },
      { data: invoice, confidence: asScores(scores({ terms: 0.4 })) },
    );
    vi.mocked(modelFor).mockReturnValue(traced(model, query));
    await takeTraces();

    await new InngestTestEngine({
      function: documentApproval,
      events: [{ name: "document/received", data: { id } }],
    }).executeStep("review");

    expect(modelFor).toHaveBeenCalledWith("extract");
    expect(model.doGenerateCalls).toHaveLength(2);
    expect(await takeTraces()).toEqual([
      { tenant: "workflow", name: "classify", prompt: null },
      { tenant: "workflow", name: "extract", prompt: null },
    ]);
    for (const { prompt } of model.doGenerateCalls) {
      expect(prompt[1].content).toMatchObject([
        { type: "file", mediaType: "application/pdf", data: { data: BYTES } },
      ]);
    }
    expect(await getItem(id)).toMatchObject({
      status: "awaiting_review",
      kind: "invoice",
      record: invoice,
      confidence: scores({ terms: 0.4 }),
      review: ["terms"],
    });
  });

  test("refuses corrections that don't fit, without repeating them", async () => {
    const { error } = await answered(id, ["total"], {
      decision: "approved",
      corrections: { total: "sixteen hundred" },
    });
    expect(error).toMatchObject({
      message: "The corrected record doesn't fit its kind. Check total.",
    });
    expect(await listRequests()).toEqual([]);
  });

  test("marks the document failed when the run fails", async () => {
    const { onFailure } = documentApproval.opts;
    // Only what the handler reads of the engine's failure event.
    await (onFailure as unknown as (input: unknown) => Promise<void>)({
      event: { data: { event: { data: { id } } } },
      error: new Error("The API is down"),
    });
    expect(await getItem(id)).toMatchObject({
      status: "failed",
      error: "The API is down",
    });
  });
});
