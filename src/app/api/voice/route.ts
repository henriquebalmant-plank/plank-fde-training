// For agents: a call can create a request and spends on the Anthropic key. The
// turn and output limits bound what one call can cost.

import { z } from "zod";

import { track } from "@/lib/analytics";
import { authorized } from "@/lib/current-user";
import { modelFor } from "@/lib/models";
import { readBody } from "@/lib/read-body";
import { withTrace } from "@/lib/tracing";
import { visitorId } from "@/lib/visitor";
import { voiceTurn, type VoiceReply } from "@/lib/voice";
import type { Turn } from "@/lib/voice-model";

import { PostRequestSchema, type ErrorResponse } from "./types";

/** Seconds a turn may take: at most two calls to the small model. */
export const maxDuration = 60;

/**
 * Largest POST body accepted, in bytes: 10 turns of 2,000 characters fit even
 * when JSON escapes each character as six bytes (\u00e9).
 */
const MAX_BODY_BYTES = 128 * 1024;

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
    return badRequest(formErrors[0] ?? "Invalid turns.", fieldErrors);
  }

  const caller = (await visitorId()) ?? "anonymous";
  const reply = await withTrace({ caller, name: "voice" }, () =>
    answer(parsed.data.turns),
  );
  if (reply.request) {
    await track("request_submitted", {
      requestId: reply.request.id,
      team: reply.request.team,
      priority: reply.request.priority,
      channel: "voice",
    });
  }
  return Response.json(reply);
}

/**
 * Next.js logs an uncaught error with all its fields, and the AI SDK's errors
 * carry the prompt and the reply: what the caller said. Rethrow the message
 * alone.
 */
async function answer(turns: Turn[]): Promise<VoiceReply> {
  try {
    return await voiceTurn(turns, modelFor("triage"));
  } catch (error) {
    const reason =
      error instanceof Error ? `${error.name}: ${error.message}` : "unknown";
    throw new Error(`Voice turn failed: ${reason}`);
  }
}

function badRequest(error: string, fieldErrors?: ErrorResponse["fieldErrors"]) {
  const body: ErrorResponse = { error, fieldErrors };
  return Response.json(body, { status: 400 });
}

function tooLarge() {
  const body: ErrorResponse = { error: "Body must be 128 KB or smaller." };
  return Response.json(body, { status: 413 });
}
