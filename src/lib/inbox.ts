import "server-only";

import { io } from "next/cache";
import { z } from "zod";

import { query } from "@/lib/db";
import { storedSchemas, type DocumentType } from "@/lib/document-model";
import { MEDIA_TYPES, type MediaType, type Source } from "@/lib/extract";
import { INBOX_STATUSES, type InboxItem } from "@/lib/inbox-model";

// Uploaded documents, from the upload to the request they become. The file is
// kept so that a workflow step can read it again from its id. Documents are
// personal, so never log what one says.

const KINDS = Object.keys(storedSchemas) as [DocumentType, ...DocumentType[]];

const InboxItemSchema = z
  .object({
    id: z.uuid(),
    name: z.string(),
    mediaType: z.enum(MEDIA_TYPES),
    status: z.enum(INBOX_STATUSES),
    kind: z.enum(KINDS).nullable(),
    // Both database drivers return jsonb already parsed.
    record: z.record(z.string(), z.unknown()).nullable(),
    confidence: z.record(z.string(), z.number()).nullable(),
    review: z.array(z.string()),
    requestId: z.uuid().nullable(),
    requestTitle: z.string().nullable(),
    error: z.string().nullable(),
    createdAt: z.date(),
    updatedAt: z.date(),
  })
  .transform((item) => ({ ...item, record: inOrder(item.kind, item.record) }));

/**
 * The record with its fields in the schema's order, which jsonb loses. One
 * that doesn't fit its schema stays as it is, so it can't break the list.
 */
function inOrder(kind: InboxItem["kind"], record: InboxItem["record"]) {
  if (!kind || !record) return record;
  const parsed = storedSchemas[kind].safeParse(record);
  return parsed.success ? parsed.data : record;
}

// Every column but the bytes, which only fileOf reads.
const SELECT = `select inbox.id, inbox.name, inbox.media_type as "mediaType",
    inbox.status, inbox.kind, inbox.record, inbox.confidence, inbox.review,
    inbox.request_id as "requestId", requests.title as "requestTitle",
    inbox.error, inbox.created_at as "createdAt",
    inbox.updated_at as "updatedAt"
  from inbox left join requests on requests.id = inbox.request_id`;

// Postgres rejects an id that isn't a UUID with an error.
const isId = (id: string) => z.uuid().safeParse(id).success;

async function find(id: string): Promise<InboxItem | undefined> {
  if (!isId(id)) return undefined;
  const [row] = await query(`${SELECT} where inbox.id = $1`, [id]);
  return row ? InboxItemSchema.parse(row) : undefined;
}

/** Keeps an uploaded file, with status received. */
export async function receive(file: {
  name: string;
  mediaType: MediaType;
  data: Uint8Array;
}): Promise<InboxItem> {
  const [row] = await query<{ id: string }>(
    `insert into inbox (name, media_type, bytes) values ($1, $2, $3)
     returning id`,
    [file.name, file.mediaType, file.data],
  );
  const item = await find(row.id);
  if (!item) throw new Error("The document was deleted as it was received.");
  return item;
}

/** Deletes documents nothing will process: their events weren't sent. */
export async function discard(ids: string[]): Promise<void> {
  // One statement each, because the two drivers take arrays differently.
  await Promise.all(
    ids
      .filter(isId)
      .map((id) => query("delete from inbox where id = $1", [id])),
  );
}

/**
 * The uploaded file, ready for the model. Undefined too for one that retention
 * has deleted (src/lib/retention.ts): the document's record stays without it.
 */
export async function fileOf(
  id: string,
): Promise<Extract<Source, { kind: "file" }> | undefined> {
  if (!isId(id)) return undefined;
  const [row] = await query(
    `select bytes, media_type as "mediaType" from inbox
     where id = $1 and bytes is not null`,
    [id],
  );
  if (!row) return undefined;
  const { bytes, mediaType } = FileSchema.parse(row);
  // postgres.js gives a Buffer and PGlite a Uint8Array.
  return { kind: "file", data: new Uint8Array(bytes), mediaType };
}

const FileSchema = z.object({
  bytes: z.instanceof(Uint8Array),
  mediaType: z.enum(MEDIA_TYPES),
});

/** The document with this id, or undefined when there is none. */
export async function getItem(id: string): Promise<InboxItem | undefined> {
  // Request-time data, so documents stay out of the prerendered shell.
  await io();
  return find(id);
}

type Changes = Partial<
  Pick<
    InboxItem,
    | "status"
    | "kind"
    | "record"
    | "confidence"
    | "review"
    | "requestId"
    | "error"
  >
>;

// The columns updateItem may set. The SQL is built from these names, never
// from the caller's keys.
const COLUMNS = {
  status: "status",
  kind: "kind",
  record: "record",
  confidence: "confidence",
  review: "review",
  requestId: "request_id",
  error: "error",
} satisfies Record<keyof Changes, string>;

/** Sets the fields given and leaves the others. An unknown id does nothing. */
export async function updateItem(id: string, changes: Changes): Promise<void> {
  const fields = (Object.keys(COLUMNS) as (keyof Changes)[]).filter(
    (field) => changes[field] !== undefined,
  );
  if (fields.length === 0 || !isId(id)) return;
  const sets = fields.map((field, i) => `${COLUMNS[field]} = $${i + 2}`);
  await query(
    `update inbox set ${sets.join(", ")}, updated_at = now() where id = $1`,
    // The values themselves: both drivers serialize a value bound to a jsonb
    // column, so a JSON string would be encoded twice.
    [id, ...fields.map((field) => changes[field])],
  );
}

/** The newest documents, newest first. */
export async function listInbox(limit = 50): Promise<InboxItem[]> {
  await io();
  const rows = await query(
    `${SELECT} order by inbox.created_at desc, inbox.seq desc limit $1`,
    [limit],
  );
  return rows.map((row) => InboxItemSchema.parse(row));
}

/** Documents waiting for review, received over this long ago, oldest first. */
export async function waitingSince(hours: number): Promise<InboxItem[]> {
  const rows = await query(
    `${SELECT}
     where inbox.status = 'awaiting_review'
       and inbox.created_at < now() - $1 * interval '1 hour'
     order by inbox.created_at, inbox.seq`,
    [hours],
  );
  return rows.map((row) => InboxItemSchema.parse(row));
}
