import "server-only";

import type { LanguageModel } from "ai";
import { io } from "next/cache";
import { z } from "zod";

import { query } from "@/lib/db";
import {
  MAX_DOCUMENT_BYTES,
  schemas,
  storedSchemas,
  type Document,
  type DocumentType,
} from "@/lib/document-model";
import { classify, toRequest } from "@/lib/documents";
import {
  extract,
  MEDIA_TYPES,
  type Extraction,
  type MediaType,
  type Source,
} from "@/lib/extract";
import type { WorkRequest } from "@/lib/request-model";
import { createRequest } from "@/lib/requests";
import { applyRules } from "@/lib/rules";

// Documents filed as requests. WorkBot keeps the record it read, not the
// file. Documents are personal, so never log what one says.

const common = {
  id: z.string(),
  requestId: z.uuid(),
  name: z.string(),
  // Both database drivers return jsonb already parsed.
  confidence: z.record(z.string(), z.number()),
  review: z.array(z.string()),
  createdAt: z.date(),
};

const StoredDocumentSchema = z.discriminatedUnion("type", [
  z.object({
    ...common,
    type: z.literal("invoice"),
    data: storedSchemas.invoice,
  }),
  z.object({ ...common, type: z.literal("email"), data: storedSchemas.email }),
  z.object({
    ...common,
    type: z.literal("letter"),
    data: storedSchemas.letter,
  }),
  z.object({ ...common, type: z.literal("job"), data: storedSchemas.job }),
]);

export type StoredDocument = Document & {
  id: string;
  requestId: string;
  name: string;
  /** The model's score for each field, from 0 to 1. */
  confidence: Record<string, number>;
  /** The fields someone should check. */
  review: string[];
  createdAt: Date;
};

const COLUMNS = `id::text as id, request_id as "requestId", type, name, data,
  confidence, review, created_at as "createdAt"`;

/** The fields to check: the model's doubts, then what a rule flags. */
export function toReview(
  type: DocumentType,
  record: Record<string, unknown>,
  review: string[],
): string[] {
  if (type !== "invoice") return review;
  return [...new Set([...review, ...applyRules("invoice", record).flags])];
}

/**
 * Keeps what WorkBot read in a document with its request. The invoice rules
 * add to `review`, unless the document is `checked`: then the rules have run,
 * and a person has approved what they flagged.
 */
export async function saveDocument(
  requestId: string,
  document: Document & Pick<StoredDocument, "name" | "confidence" | "review">,
  { checked = false } = {},
): Promise<StoredDocument> {
  const { type, name, data, confidence } = document;
  const review = checked
    ? document.review
    : toReview(type, data, document.review);
  // The values themselves: both drivers serialize a value bound to a jsonb
  // column, so a JSON string would be encoded twice.
  const [row] = await query(
    `insert into documents (request_id, type, name, data, confidence, review)
     values ($1, $2, $3, $4, $5, $6)
     returning ${COLUMNS}`,
    [requestId, type, name, data, confidence, review],
  );
  return StoredDocumentSchema.parse(row);
}

/** The request's documents, newest first. */
export async function listDocuments(
  requestId: string,
): Promise<StoredDocument[]> {
  // Request-time data, so documents stay out of the prerendered shell.
  await io();
  // Postgres rejects an id that isn't a UUID with an error.
  if (!z.uuid().safeParse(requestId).success) return [];
  const rows = await query(
    `select ${COLUMNS} from documents
     where request_id = $1
     order by created_at desc, id desc`,
    [requestId],
  );
  return rows.map((row) => StoredDocumentSchema.parse(row));
}

/** Every document, oldest first. */
export async function allDocuments(): Promise<StoredDocument[]> {
  const rows = await query(
    `select ${COLUMNS} from documents order by created_at, id`,
  );
  return rows.map((row) => StoredDocumentSchema.parse(row));
}

/**
 * Files a document as a work request: names its kind, reads it with that
 * kind's schema, creates the request and keeps the record with it. Nothing is
 * stored when the document can't be read.
 */
export async function ingest(
  source: Source,
  name: string,
  model: LanguageModel,
): Promise<{ request: WorkRequest; document: StoredDocument }> {
  const type = await classify(source, model);
  const { data, confidence, review } = (await extract(
    source,
    schemas[type],
    model,
  )) as Extraction<Document["data"]>;
  // The schema that read the data is the one of this type.
  const document = { type, data } as Document;

  const created = await createRequest(toRequest(document));
  // toRequest gives a valid request, so this means the two disagree.
  if (!created.success) throw created.error;
  const { request } = created;
  return {
    request,
    document: await saveDocument(request.id, {
      ...document,
      name,
      confidence,
      review,
    }),
  };
}

const isMediaType = (type: string): type is MediaType =>
  (MEDIA_TYPES as readonly string[]).includes(type);

/**
 * The source in an uploaded file, or why it is refused. The size and the type
 * are checked before the file's bytes are read.
 */
export async function fromUpload(
  value: FormDataEntryValue | null,
): Promise<
  { source: Source; name: string } | { refused: "missing" | "type" | "size" }
> {
  if (!(value instanceof File) || value.size === 0) {
    return { refused: "missing" };
  }
  if (value.size > MAX_DOCUMENT_BYTES) return { refused: "size" };
  if (!isMediaType(value.type)) return { refused: "type" };
  return {
    source: {
      kind: "file",
      data: new Uint8Array(await value.arrayBuffer()),
      mediaType: value.type,
    },
    name: value.name,
  };
}
