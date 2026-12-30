import "server-only";

import { NonRetriableError } from "inngest";

import { inngest } from "@/inngest/client";
import { documentReceived, documentReviewed } from "@/inngest/events";
import {
  DOCUMENT_LABELS,
  schemas,
  storedSchemas,
  type Document,
  type DocumentType,
} from "@/lib/document-model";
import { classify, toRequest } from "@/lib/documents";
import { saveDocument, toReview } from "@/lib/documents-store";
import { extract } from "@/lib/extract";
import { fileOf, getItem, updateItem } from "@/lib/inbox";
import { modelFor } from "@/lib/models";
import { notify } from "@/lib/notify";
import { createRequest } from "@/lib/requests";
import { withTrace } from "@/lib/tracing";

// Takes a document from the inbox to a request. A step that finished isn't run
// again: a retry or a restart continues after it, with the result it returned.
// A step can still run twice when it fails near its end, so each one has at
// most one insert, and it comes last.

const INBOX = "/admin/inbox";

/** The uploaded file. A retry can't bring back one that isn't there. */
async function read(id: string) {
  const file = await fileOf(id);
  if (!file) throw new NonRetriableError(`Document ${id} isn't in the inbox.`);
  return file;
}

/** The record with the reviewer's corrections, checked against its schema. */
function correct(
  type: DocumentType,
  record: Record<string, unknown>,
  corrections: Record<string, unknown> = {},
): Record<string, unknown> {
  const parsed = storedSchemas[type].safeParse({ ...record, ...corrections });
  if (parsed.success) return parsed.data;
  // The fields only: the values are the document's.
  const fields = new Set(parsed.error.issues.map(({ path }) => path[0]));
  throw new NonRetriableError(
    `The corrected record doesn't fit its kind. Check ${[...fields].join(", ")}.`,
  );
}

export const documentApproval = inngest.createFunction(
  {
    id: "document-approval",
    retries: 3,
    triggers: [documentReceived],
    // Runs when a step has used up its retries, or can't be retried.
    onFailure: async ({ event, error }) => {
      const { id } = event.data.event.data;
      await updateItem(id, { status: "failed", error: error.message });
    },
  },
  async ({ event, step }) => {
    const { id } = event.data;

    const kind = await step.run("classify", async () => {
      const file = await read(id);
      const type = await withTrace(
        { caller: "workflow", name: "classify" },
        () => classify(file, modelFor("extract")),
      );
      await updateItem(id, { kind: type });
      return type;
    });

    const extracted = await step.run("extract", async () => {
      const file = await read(id);
      const { data, confidence, review } = await withTrace(
        { caller: "workflow", name: "extract" },
        () => extract(file, schemas[kind], modelFor("extract")),
      );
      const record: Record<string, unknown> = data;
      await updateItem(id, { status: "extracted", record, confidence, review });
      return { record, confidence, review };
    });

    // A step, so that a run keeps its answer when the rules change while it
    // waits for a person.
    const review = await step.run("apply-rules", async () => {
      const fields = toReview(kind, extracted.record, extracted.review);
      await updateItem(id, { review: fields });
      return fields;
    });

    let { record } = extracted;
    if (review.length > 0) {
      await step.run("ask-for-review", async () => {
        await updateItem(id, { status: "awaiting_review" });
        await notify(
          "reviewers",
          `${DOCUMENT_LABELS[kind]} to review. Check ${review.join(", ")}.`,
          INBOX,
        );
      });

      const answer = await step.waitForEvent("review", {
        event: documentReviewed,
        match: "data.id",
        timeout: "3d",
      });
      if (!answer) {
        await step.run("expire", () => updateItem(id, { status: "expired" }));
        return { status: "expired" };
      }
      if (answer.data.decision === "rejected") {
        await step.run("reject", () => updateItem(id, { status: "rejected" }));
        return { status: "rejected" };
      }
      record = correct(kind, record, answer.data.corrections);
    }
    // The schema of this kind read the record.
    const document = { type: kind, data: record } as Document;

    const request = await step.run("file", async () => {
      const created = await createRequest(toRequest(document));
      // toRequest gives a valid request, so this means the two disagree.
      if (!created.success) throw created.error;
      const { id, title, team } = created.request;
      return { id, title, team };
    });

    await step.run("attach", async () => {
      const item = await getItem(id);
      if (!item) {
        throw new NonRetriableError(`Document ${id} isn't in the inbox.`);
      }
      // Nothing is left to check: the model was sure and no rule flagged
      // it, or a person has looked.
      await updateItem(id, {
        status: "stored",
        record,
        review: [],
        requestId: request.id,
      });
      await saveDocument(
        request.id,
        {
          ...document,
          name: item.name,
          confidence: extracted.confidence,
          review: [],
        },
        { checked: true },
      );
    });

    await step.run("notify", () =>
      notify(
        "uploader",
        `Filed with ${request.team}: ${request.title}`,
        `/requests/${request.id}`,
      ),
    );
    return { status: "stored", requestId: request.id };
  },
);
