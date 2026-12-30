import { eventType } from "inngest";
import { z } from "zod";

// The events that start or resume a workflow. The engine stores each one, so
// they carry ids, decisions and corrected fields, never a document's contents.

/** A document is in the inbox. `id` is its inbox row. */
export const documentReceived = eventType("document/received", {
  schema: z.object({ id: z.uuid() }),
});

/** A person decided on a document that was waiting for review. */
export const documentReviewed = eventType("document/reviewed", {
  schema: z.object({
    id: z.uuid(),
    decision: z.enum(["approved", "rejected"]),
    /** The fields the reviewer changed, by name. */
    corrections: z.record(z.string(), z.unknown()).optional(),
  }),
});

/** Someone asked for the daily reminders now. */
export const remindersRequested = eventType("reminders/requested");

/** Someone asked for the hourly check on failures and spend now. */
export const watchRequested = eventType("watch/requested");

/** Someone asked for the tickets and contacts to be brought up to date now. */
export const ticketsSyncRequested = eventType("tickets/sync-requested");

/** Someone asked for the copy to be compared with the ticketing system now. */
export const ticketsReconcileRequested = eventType(
  "tickets/reconcile-requested",
);
