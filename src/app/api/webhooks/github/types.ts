import { z } from "zod";

import { IssueSchema } from "@/lib/unified";

/**
 * POST body: GitHub's `issues` event. Only what WorkBot reads is checked, and
 * the issue keeps its other fields, because the copy stores the whole record.
 */
export const IssueEventSchema = z.object({
  /** Such as "opened", "edited" or "deleted". */
  action: z.string(),
  repository: z.object({ full_name: z.string() }),
  issue: IssueSchema,
});
export type IssueEvent = z.infer<typeof IssueEventSchema>;

/** 200: the ticket, and what the delivery did to its row. */
export const ReceivedResponseSchema = z.object({
  id: z.string(),
  /** stale: the row is newer, so it stayed as it is. */
  outcome: z.enum(["stored", "stale", "deleted"]),
});
export type ReceivedResponse = z.infer<typeof ReceivedResponseSchema>;

/** 400, 401 and 413. The 204 has no body. */
export const ErrorResponseSchema = z.object({
  error: z.string(),
  fieldErrors: z.record(z.string(), z.array(z.string())).optional(),
});
export type ErrorResponse = z.infer<typeof ErrorResponseSchema>;
