import { z } from "zod";

/** GET /api/health: 200 when the database answers, 503 when it doesn't. */
export const HealthResponseSchema = z.object({
  status: z.enum(["ok", "error"]),
  database: z.enum(["ok", "unreachable"]),
  commit: z.string(),
});

export type HealthResponse = z.infer<typeof HealthResponseSchema>;
