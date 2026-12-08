// Public by design: the project has no auth yet, so anyone can list and
// create requests. Add a caller check to POST when auth lands.

import { connection } from "next/server";
import { z } from "zod";

import { createRequest, listRequests } from "@/lib/requests";

import type { CreatedResponse, ErrorResponse, ListResponse } from "./types";

/** Largest POST body accepted, in bytes. */
const MAX_BODY_BYTES = 10 * 1024;

export async function GET() {
  // With Cache Components on, a handler that touches no request data is
  // prerendered at build time. The list changes, so wait for the request.
  await connection();

  const body: ListResponse = { requests: await listRequests() };
  return Response.json(body, { headers: { "Cache-Control": "no-store" } });
}

export async function POST(request: Request) {
  // Reject an oversized body before reading it. The header can be missing
  // or wrong (chunked uploads), so the read itself also stops at the limit.
  const header = request.headers.get("content-length");
  if (header !== null) {
    if (!/^\d+$/.test(header)) {
      const body: ErrorResponse = { error: "Invalid Content-Length." };
      return Response.json(body, { status: 400 });
    }
    if (Number(header) > MAX_BODY_BYTES) return tooLarge();
  }

  const text = await readBody(request, MAX_BODY_BYTES);
  if (text === null) return tooLarge();

  let input: unknown;
  try {
    input = JSON.parse(text);
  } catch {
    const body: ErrorResponse = { error: "Body must be JSON." };
    return Response.json(body, { status: 400 });
  }

  const result = await createRequest(input);
  if (!result.success) {
    const { formErrors, fieldErrors } = z.flattenError(result.error);
    const body: ErrorResponse = {
      // formErrors explains a body that is not an object at all.
      error: formErrors[0] ?? "Invalid request.",
      fieldErrors,
    };
    return Response.json(body, { status: 400 });
  }

  const body: CreatedResponse = { request: result.request };
  return Response.json(body, { status: 201 });
}

/**
 * Reads the body as UTF-8 text, giving up (and returning null) as soon as it
 * passes `limit` bytes, so an oversized upload is never held in memory whole.
 */
async function readBody(request: Request, limit: number) {
  if (!request.body) return "";
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > limit) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString("utf8");
}

function tooLarge() {
  const body: ErrorResponse = { error: "Body must be 10 KB or smaller." };
  return Response.json(body, { status: 413 });
}
