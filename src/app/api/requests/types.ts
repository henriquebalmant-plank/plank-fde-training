import { z } from "zod";

import { type NewRequestInput } from "@/lib/request-model";
import { WorkRequestSchema } from "@/lib/teams";

// Client code must import from this file with `import type` only, so Zod
// stays out of the browser bundle.

/** POST body: validated by the model's NewRequestSchema in createRequest. */
export type PostRequest = NewRequestInput;

/** GET 200: every request, newest first. */
export const ListResponseSchema = z.object({
  requests: z.array(WorkRequestSchema),
});
export type ListResponse = z.infer<typeof ListResponseSchema>;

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
