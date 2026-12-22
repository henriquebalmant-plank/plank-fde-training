import "server-only";

import { io } from "next/cache";
import { z } from "zod";

import { query } from "@/lib/db";
import type { Investigation } from "@/lib/investigate";

// Research reports, filed on the request they investigate. Every run adds a
// row; the request page shows the latest one.

const ReportSchema = z.object({
  id: z.string(),
  requestId: z.uuid(),
  report: z.string(),
  // Both database drivers return jsonb already parsed.
  findings: z.array(z.object({ fact: z.string(), source: z.string() })),
  dollars: z.number(),
  createdAt: z.date(),
});

export type Report = z.infer<typeof ReportSchema>;

const COLUMNS = `id::text as id, request_id as "requestId", report, findings,
  dollars, created_at as "createdAt"`;

/** Files a finished investigation on its request. */
export async function saveReport(
  requestId: string,
  investigation: Pick<Investigation, "report" | "findings" | "total">,
): Promise<Report> {
  const { report, findings, total } = investigation;
  // Through text: given a jsonb parameter, postgres.js would encode the
  // string a second time and store a JSON string instead of the array.
  const [row] = await query(
    `insert into reports (request_id, report, findings, dollars)
     values ($1, $2, $3::text::jsonb, $4)
     returning ${COLUMNS}`,
    [requestId, report, JSON.stringify(findings), total],
  );
  return ReportSchema.parse(row);
}

/** The newest report on this request, or undefined when it has none. */
export async function latestReport(
  requestId: string,
): Promise<Report | undefined> {
  // Request-time data, so the report stays out of the prerendered shell.
  await io();
  // Postgres rejects an id that isn't a UUID with an error.
  if (!z.uuid().safeParse(requestId).success) return undefined;
  const [row] = await query(
    `select ${COLUMNS} from reports
     where request_id = $1
     order by created_at desc, id desc
     limit 1`,
    [requestId],
  );
  return row ? ReportSchema.parse(row) : undefined;
}
