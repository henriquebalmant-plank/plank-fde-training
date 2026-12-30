import { z } from "zod";
import { WorkRequestSchema } from "@/lib/teams";

// Client code must import from this file with `import type` only, so Zod
// stays out of the browser bundle.

const TurnSchema = z.object({
  who: z.enum(
    ["caller", "workbot"],
    "Each turn is the caller's or the assistant's.",
  ),
  text: z
    .string()
    .trim()
    .min(1, "A turn can't be empty.")
    .max(2000, "Keep each turn to 2,000 characters."),
});

/** POST body: the call so far, oldest turn first. */
export const PostRequestSchema = z.object({
  turns: z
    .array(TurnSchema)
    .min(1, "Send at least one turn.")
    .max(10, "Keep the call to 10 turns.")
    .refine(
      (turns) => turns.length === 0 || turns.at(-1)?.who === "caller",
      "The last turn must be the caller's.",
    ),
});
export type PostRequest = z.infer<typeof PostRequestSchema>;

/** POST 200: WorkBot's next line, with the filed request when `done`. */
export const VoiceReplySchema = z.object({
  say: z.string().min(1).max(300),
  done: z.boolean(),
  request: WorkRequestSchema.optional(),
});

/** 400 and 413: a message, plus field errors when the body failed the schema. */
export const ErrorResponseSchema = z.object({
  error: z.string(),
  fieldErrors: z.record(z.string(), z.array(z.string())).optional(),
});
export type ErrorResponse = z.infer<typeof ErrorResponseSchema>;
