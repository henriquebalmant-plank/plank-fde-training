import { z } from "zod";

/**
 * POST body: GitHub's `issues` event. Only what WorkBot reads is checked, and
 * the issue keeps its other fields, because the copy stores the whole record.
 */
export const IssueEventSchema = z.object({
  /** Such as "opened", "edited" or "deleted". */
  action: z.string(),
  repository: z.object({ full_name: z.string() }),
  issue: z.looseObject({
    number: z.number().int().positive(),
    title: z.string(),
    body: z.string().nullish(),
    state: z.string(),
    assignees: z.array(z.looseObject({ login: z.string() })).nullish(),
    labels: z
      .array(z.union([z.string(), z.looseObject({ name: z.string() })]))
      .nullish(),
    updated_at: z.iso.datetime({ offset: true }),
  }),
});
export type IssueEvent = z.infer<typeof IssueEventSchema>;

/** 400, 401 and 413. The 204 has no body. */
export const ErrorResponseSchema = z.object({
  error: z.string(),
  fieldErrors: z.record(z.string(), z.array(z.string())).optional(),
});
export type ErrorResponse = z.infer<typeof ErrorResponseSchema>;
