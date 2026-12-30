"use server";

import { refresh } from "next/cache";
import { z } from "zod";

import { inngest } from "@/inngest/client";
import {
  documentReceived,
  documentReviewed,
  remindersRequested,
} from "@/inngest/events";
import { requireUser } from "@/lib/current-user";
import { MAX_DOCUMENT_BYTES } from "@/lib/document-model";
import { fromUpload } from "@/lib/documents-store";
import { discard, getItem, receive } from "@/lib/inbox";
import { MAX_BATCH_FILES } from "@/lib/inbox-model";

// For agents: a Server Action is a public endpoint, whatever page shows it, and
// an upload spends on the Anthropic key. The limits on a batch bound what one
// upload can cost.

/**
 * Keeps the uploaded files and starts one workflow run for each. Returns
 * before any model reads them: the runs do that.
 */
export async function uploadDocuments(formData: FormData): Promise<void> {
  await requireUser("agent");
  const files = formData
    .getAll("documents")
    .filter((value) => value instanceof File);
  // The page checks both limits, so leave a batch over them as it is.
  if (files.length > MAX_BATCH_FILES) return;
  const bytes = files.reduce((total, file) => total + file.size, 0);
  if (bytes > MAX_DOCUMENT_BYTES) return;

  const ids: string[] = [];
  try {
    // In turn, so the inbox lists them in the order they were chosen.
    for (const file of files) {
      const upload = await fromUpload(file);
      // The picker offers only the types WorkBot reads.
      if ("refused" in upload || upload.source.kind !== "file") continue;
      const { data, mediaType } = upload.source;
      const item = await receive({ name: upload.name, mediaType, data });
      ids.push(item.id);
    }
    if (ids.length === 0) return;
    await inngest.send(ids.map((id) => documentReceived.create({ id })));
  } catch (error) {
    // Without its event, a document would wait in the inbox forever.
    await discard(ids);
    throw error;
  }

  refresh();
}

const ReviewSchema = z.object({
  id: z.uuid(),
  decision: z.enum(["approved", "rejected"]),
});

/** Sends a person's decision to the run that is waiting for it. */
export async function review(id: string, decision: string): Promise<void> {
  await requireUser("agent");
  const parsed = ReviewSchema.safeParse({ id, decision });
  // The buttons only send valid decisions, so this means a forged request.
  if (!parsed.success) return;

  // On a page left open, the document may have been decided on already.
  const item = await getItem(parsed.data.id);
  if (item?.status === "awaiting_review") {
    await inngest.send(documentReviewed.create(parsed.data));
  }

  refresh();
}

/** Runs the daily reminders now. */
export async function runReminders(): Promise<void> {
  await requireUser("agent");
  await inngest.send(remindersRequested.create());

  refresh();
}
