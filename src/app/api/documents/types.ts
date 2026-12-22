import { z } from "zod";

import { schemas, type DocumentType } from "@/lib/document-model";
import { WorkRequestSchema } from "@/lib/request-model";

// Client code must import from this file with `import type` only, so Zod
// stays out of the browser bundle.

/** The most characters of pasted text: all that the model reads. */
export const MAX_TEXT = 20_000;

/** JSON body: a document's text, or the address of a public web page. */
export const PostRequestSchema = z
  .object({
    text: z
      .string()
      .trim()
      .min(1, "Give the document's text.")
      .max(MAX_TEXT, "Keep the text to 20,000 characters.")
      .optional(),
    url: z
      .url("Give a full URL.")
      .max(2_000, "Keep the URL to 2,000 characters.")
      .optional(),
  })
  .refine(
    ({ text, url }) => (text === undefined) !== (url === undefined),
    "Give either text or url.",
  );
export type PostRequest = z.infer<typeof PostRequestSchema>;

const documentTypes = Object.keys(schemas) as [DocumentType];

/** The stored record. Its `data` has the fields of its type's schema. */
export const DocumentSchema = z.object({
  id: z.string(),
  requestId: z.uuid(),
  type: z.enum(documentTypes),
  name: z.string(),
  data: z.record(z.string(), z.unknown()),
  confidence: z.record(z.string(), z.number()),
  review: z.array(z.string()),
  createdAt: z.iso.datetime(),
});

/** POST 201: the request the document filed, and the record read from it. */
export const CreatedResponseSchema = z.object({
  request: WorkRequestSchema,
  document: DocumentSchema,
});
export type CreatedResponse = z.infer<typeof CreatedResponseSchema>;

/** 400 and 413: a message, plus field errors when the body failed the schema. */
export const ErrorResponseSchema = z.object({
  error: z.string(),
  fieldErrors: z.record(z.string(), z.array(z.string())).optional(),
});
export type ErrorResponse = z.infer<typeof ErrorResponseSchema>;
