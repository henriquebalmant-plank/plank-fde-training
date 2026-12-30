// The save_note tool: keeps notes in the notes table (src/lib/schema.ts).
// The terminal chat loads this as plain Node, so the query function comes in
// as a parameter (src/lib/db.ts in the app, cli/db.ts in the terminal) and
// imports stay relative.
import { z } from "zod";

import { customer } from "../customer";
import type { Query } from "../tools";
import { tool } from "../tool";

/** The longest note, so one call can't fill the table with a whole document. */
export const MAX_NOTE_LENGTH = 2000;

export type Note = { id: string; text: string; created_at: Date };

/** Saves one note and returns it with its id. */
export async function saveNote(query: Query, text: string): Promise<Note> {
  const [note] = await query<Note>(
    "insert into notes (text) values ($1) returning id, text, created_at",
    [text],
  );
  return note;
}

export function saveNoteTool(query: Query) {
  return tool({
    name: "save_note",
    access: "agent",
    description:
      `Save a note for later. Call it when the user asks ${customer.assistant} to remember ` +
      "or note something, e.g. 'Remember that the Q3 offsite is in Lisbon' " +
      'saves "The Q3 offsite is in Lisbon". Pass the note as one short, ' +
      "self-contained sentence. Returns the saved note's id.",
    input: z.object({
      text: z
        .string()
        .trim()
        .min(1)
        .max(MAX_NOTE_LENGTH)
        .describe("The note, written so it makes sense on its own later"),
    }),
    async run({ text }) {
      const note = await saveNote(query, text);
      return `Saved note ${note.id}.`;
    },
  });
}
