import { z } from "zod";

import { WorkRequestSchema } from "@/lib/request-model";

// Client code must import from this file with `import type` only, so Zod
// stays out of the browser bundle.

/** POST body: a message as someone wrote it, such as an email. */
export const PostRequestSchema = z.object({
  message: z
    .string()
    .trim()
    .min(10, "Write at least 10 characters.")
    .max(10_000, "Keep the message to 10,000 characters."),
});
export type PostRequest = z.infer<typeof PostRequestSchema>;

/** POST 201: the stored request. */
export const CreatedResponseSchema = z.object({
  request: WorkRequestSchema,
});
export type CreatedResponse = z.infer<typeof CreatedResponseSchema>;

/** 400 and 413: a message, plus field errors when the body failed the schema. */
export const ErrorResponseSchema = z.object({
  error: z.string(),
  fieldErrors: z.record(z.string(), z.array(z.string())).optional(),
});
export type ErrorResponse = z.infer<typeof ErrorResponseSchema>;
