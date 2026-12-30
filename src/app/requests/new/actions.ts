"use server";

import { redirect } from "next/navigation";
import { z } from "zod";

import { track } from "@/lib/analytics";
import { requireUser } from "@/lib/current-user";
import { fromUpload, ingest } from "@/lib/documents-store";
import { modelFor } from "@/lib/models";
import type { NewRequestInput } from "@/lib/request-model";
import { createRequest } from "@/lib/requests";
import { withTrace } from "@/lib/tracing";
import { visitorId } from "@/lib/visitor";

// For agents: a Server Action is a public endpoint, whatever page shows it, and
// filing from a document spends on the Anthropic key. The file's size and the
// output limits bound what one document can cost.

type Field = keyof NewRequestInput;

/** What the intake form shows after a submission that failed validation. */
export type RequestFormState = {
  /** Each field's error messages, keyed by field name. */
  errors?: Partial<Record<Field, string[]>>;
  /** What was submitted, so the form can show it again. */
  values?: Record<Field, string>;
};

/** A form field as text: a missing field (or a file) counts as empty. */
function text(formData: FormData, name: Field): string {
  const value = formData.get(name);
  return typeof value === "string" ? value : "";
}

/** Validates and stores a new request, then sends the person to the list. */
export async function submitRequest(
  _prevState: RequestFormState,
  formData: FormData,
): Promise<RequestFormState> {
  await requireUser("agent");
  const values: Record<Field, string> = {
    title: text(formData, "title"),
    details: text(formData, "details"),
    team: text(formData, "team"),
    priority: text(formData, "priority"),
  };

  const result = await createRequest({
    ...values,
    // An empty priority means none was chosen, so the default applies.
    priority: values.priority || undefined,
  });
  if (!result.success) {
    return { errors: z.flattenError(result.error).fieldErrors, values };
  }

  const { request } = result;
  await track("request_submitted", {
    requestId: request.id,
    team: request.team,
    priority: request.priority,
  });

  // redirect throws, so nothing after it runs.
  redirect("/requests");
}

/** Files a request from an uploaded document, then opens that request. */
export async function submitDocument(formData: FormData): Promise<void> {
  await requireUser("agent");
  const upload = await fromUpload(formData.get("document"));
  // The page checks the size and offers only these types, so leave it as is.
  if ("refused" in upload) return;

  const caller = (await visitorId()) ?? "anonymous";
  const { request, document } = await withTrace(
    { caller, name: "documents" },
    () => ingest(upload.source, upload.name, modelFor("extract")),
  );
  await track("request_submitted", {
    requestId: request.id,
    team: request.team,
    priority: request.priority,
    channel: "document",
    document: document.type,
    toReview: document.review.length,
  });

  // redirect throws, so nothing after it runs.
  redirect(`/requests/${request.id}`);
}
