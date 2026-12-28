import "server-only";

import type { LanguageModel } from "ai";
import { z } from "zod";

import type { WorkRequest } from "@/lib/request-model";
import { createRequest } from "@/lib/requests";
import { triage } from "@/lib/triage";

export { triage, TriageSchema, type Triage } from "@/lib/triage";

// Turns a message, such as an email, into a stored work request. The model's
// part is in triage.ts. Messages are personal, so never log one.

/**
 * Triages the message and stores the result as a new open request. Throws when
 * the model fails or writes a request that NewRequestSchema rejects: the caller
 * sent a valid message, so that is the server's failure.
 */
export async function intake(
  message: string,
  model: LanguageModel,
): Promise<WorkRequest> {
  const { body, ...rest } = await triage(message, model);
  const result = await createRequest({ ...rest, details: body });
  if (!result.success) {
    throw new Error(
      `The model wrote an invalid request:\n${z.prettifyError(result.error)}`,
    );
  }
  return result.request;
}
