import "server-only";

import { io } from "next/cache";
import { z } from "zod";

import { query } from "@/lib/db";

// Recordings attached to a request. WorkBot keeps what it saw in the frames,
// not the video, so it answers later questions without reading the file again.

const RecordingSchema = z.object({
  id: z.string(),
  requestId: z.uuid(),
  name: z.string(),
  seconds: z.number(),
  // Both database drivers return jsonb already parsed.
  scenes: z.array(z.object({ at: z.number(), text: z.string() })),
  summary: z.string(),
  createdAt: z.date(),
});

export type Recording = z.infer<typeof RecordingSchema>;

const COLUMNS = `id::text as id, request_id as "requestId", name, seconds,
  scenes, summary, created_at as "createdAt"`;

/** Files what WorkBot read in a recording on its request. */
export async function saveRecording(
  requestId: string,
  recording: Pick<Recording, "name" | "seconds" | "scenes" | "summary">,
): Promise<Recording> {
  const { name, seconds, scenes, summary } = recording;
  // The array itself: both drivers serialize a value bound to a jsonb column,
  // so a JSON string would be encoded twice.
  const [row] = await query(
    `insert into recordings (request_id, name, seconds, scenes, summary)
     values ($1, $2, $3, $4, $5)
     returning ${COLUMNS}`,
    [requestId, name, seconds, scenes, summary],
  );
  return RecordingSchema.parse(row);
}

/** The request's recordings, newest first. */
export async function listRecordings(requestId: string): Promise<Recording[]> {
  // Request-time data, so recordings stay out of the prerendered shell.
  await io();
  // Postgres rejects an id that isn't a UUID with an error.
  if (!z.uuid().safeParse(requestId).success) return [];
  const rows = await query(
    `select ${COLUMNS} from recordings
     where request_id = $1
     order by created_at desc, id desc`,
    [requestId],
  );
  return rows.map((row) => RecordingSchema.parse(row));
}

/** One recording, or undefined when there is none with this id. */
export async function getRecording(id: string): Promise<Recording | undefined> {
  await io();
  // Postgres rejects an id that isn't a bigint with an error. 18 digits fit.
  if (!/^\d{1,18}$/.test(id)) return undefined;
  const [row] = await query(`select ${COLUMNS} from recordings where id = $1`, [
    id,
  ]);
  return row ? RecordingSchema.parse(row) : undefined;
}
