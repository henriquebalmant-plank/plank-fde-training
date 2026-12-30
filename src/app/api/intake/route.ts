// For agents: a call creates a request and spends on the Anthropic key. The
// message and output limits bound what one call can cost.

import { z } from "zod";

import { track } from "@/lib/analytics";
import { authorized } from "@/lib/current-user";
import { intake } from "@/lib/intake";
import { modelFor } from "@/lib/models";
import { readBody } from "@/lib/read-body";
import { withTrace } from "@/lib/tracing";

import {
  PostRequestSchema,
  type CreatedResponse,
  type ErrorResponse,
} from "./types";

/**
 * Largest POST body accepted, in bytes: 10,000 characters fit even when JSON
 * escapes each one as six bytes (\u00e9).
 */
const MAX_BODY_BYTES = 64 * 1024;

export async function POST(request: Request) {
  const access = await authorized(request, "agent");
  if ("response" in access) return access.response;

  // Reject an oversized body before reading it. The header can be missing
  // or wrong (chunked uploads), so the read itself also stops at the limit.
  const header = request.headers.get("content-length");
  if (header !== null) {
    if (!/^\d+$/.test(header)) return badRequest("Invalid Content-Length.");
    if (Number(header) > MAX_BODY_BYTES) return tooLarge();
  }

  const text = await readBody(request, MAX_BODY_BYTES);
  if (text === null) return tooLarge();

  let input: unknown;
  try {
    input = JSON.parse(text);
  } catch {
    return badRequest("Body must be JSON.");
  }

  const parsed = PostRequestSchema.safeParse(input);
  if (!parsed.success) {
    const { formErrors, fieldErrors } = z.flattenError(parsed.error);
    // formErrors explains a body that is not an object at all.
    return badRequest(formErrors[0] ?? "Invalid message.", fieldErrors);
  }

  const created = await withTrace({ caller: "api", name: "intake" }, () =>
    intake(parsed.data.message, modelFor("triage")),
  );
  await track("request_submitted", {
    requestId: created.id,
    team: created.team,
    priority: created.priority,
    channel: "api",
  });

  const body: CreatedResponse = { request: created };
  return Response.json(body, { status: 201 });
}

function badRequest(error: string, fieldErrors?: ErrorResponse["fieldErrors"]) {
  const body: ErrorResponse = { error, fieldErrors };
  return Response.json(body, { status: 400 });
}

function tooLarge() {
  const body: ErrorResponse = { error: "Body must be 64 KB or smaller." };
  return Response.json(body, { status: 413 });
}
