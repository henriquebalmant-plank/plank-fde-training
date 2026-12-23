import { z } from "zod";

// Client code must import from this file with `import type` only, so Zod
// stays out of the browser bundle.

/**
 * POST body: the envelope only. safeValidateUIMessages checks the messages
 * themselves, because it knows the shapes of the tool parts. The other fields
 * DefaultChatTransport sends (`trigger`, `messageId`) are ignored.
 */
export const PostRequestSchema = z.object({
  id: z.string().min(1),
  messages: z.array(z.unknown()).min(1),
});
export type PostRequest = z.infer<typeof PostRequestSchema>;

// 200 is a UI message stream (server-sent events), not JSON.

/** 400, 413 and 429: a message, plus field errors when the envelope is wrong. */
export const ErrorResponseSchema = z.object({
  error: z.string(),
  fieldErrors: z.record(z.string(), z.array(z.string())).optional(),
});
export type ErrorResponse = z.infer<typeof ErrorResponseSchema>;
