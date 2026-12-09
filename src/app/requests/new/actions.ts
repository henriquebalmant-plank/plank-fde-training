"use server";

import { redirect } from "next/navigation";
import { z } from "zod";

import { track } from "@/lib/analytics";
import type { NewRequestInput } from "@/lib/request-model";
import { createRequest } from "@/lib/requests";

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
