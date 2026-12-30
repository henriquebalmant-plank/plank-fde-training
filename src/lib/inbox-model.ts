// What the browser and the server share about the document inbox: no database
// here.
import type { DocumentType } from "@/lib/document-model";
import type { MediaType } from "@/lib/extract";

/** Where a document is on its way from upload to request. */
export const INBOX_STATUSES = [
  "received",
  "extracted",
  "awaiting_review",
  "stored",
  "rejected",
  "expired",
  "failed",
] as const;

export type InboxStatus = (typeof INBOX_STATUSES)[number];

/** Its run has ended, so nothing reads the file again. */
export const FINISHED_STATUSES = [
  "stored",
  "rejected",
  "expired",
  "failed",
] as const satisfies readonly InboxStatus[];

export const INBOX_STATUS_LABELS: Record<InboxStatus, string> = {
  received: "Received",
  extracted: "Reading",
  awaiting_review: "Needs review",
  stored: "Filed",
  rejected: "Rejected",
  expired: "Expired",
  failed: "Failed",
};

/** The most files one upload takes. */
export const MAX_BATCH_FILES = 10;

/** An uploaded document, without its bytes. */
export type InboxItem = {
  id: string;
  name: string;
  mediaType: MediaType;
  status: InboxStatus;
  /** Null until WorkBot has named it. Same for the record and its scores. */
  kind: DocumentType | null;
  record: Record<string, unknown> | null;
  /** The model's score for each field, from 0 to 1. */
  confidence: Record<string, number> | null;
  /** The fields someone should check. */
  review: string[];
  /** The request it was filed as, once it is. */
  requestId: string | null;
  requestTitle: string | null;
  /** Why it failed. */
  error: string | null;
  createdAt: Date;
  updatedAt: Date;
};
