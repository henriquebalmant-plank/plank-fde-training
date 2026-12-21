import { z } from "zod";

// Client code must import from this file with `import type` only, so Zod
// stays out of the browser bundle.

/**
 * The page on screen, in json-render's shape. Only the envelope is checked:
 * the model reads it as data, and the browser that sent it renders the result.
 */
const SpecSchema = z.object({
  root: z.string(),
  elements: z.record(z.string(), z.unknown()),
  state: z.record(z.string(), z.unknown()).optional(),
});

/**
 * POST body. useUIStream sends `currentSpec` every time, with an empty root
 * when there is no page yet, and a `context` that is ignored.
 */
export const PostRequestSchema = z.object({
  prompt: z
    .string()
    .trim()
    .min(1, "Describe the page you want.")
    .max(2000, "Keep the prompt to 2,000 characters."),
  currentSpec: SpecSchema.optional(),
});
export type PostRequest = z.infer<typeof PostRequestSchema>;

// 200 is a plain text stream of JSON patches, one per line, not one JSON body.

/** 400 and 413: a message, plus field errors when the body failed the schema. */
export const ErrorResponseSchema = z.object({
  error: z.string(),
  fieldErrors: z.record(z.string(), z.array(z.string())).optional(),
});
export type ErrorResponse = z.infer<typeof ErrorResponseSchema>;
