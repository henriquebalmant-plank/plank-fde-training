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
  // (chunked uploads), so check the text's size again once it is read.
  const declared = Number(request.headers.get("content-length") ?? 0);
  if (declared > MAX_BODY_BYTES) return tooLarge();

  const text = await request.text();
  if (new TextEncoder().encode(text).byteLength > MAX_BODY_BYTES) {
    return tooLarge();
  }

  let input: unknown;
  try {
    input = JSON.parse(text);
  } catch {
    const body: ErrorResponse = { error: "Body must be JSON." };
    return Response.json(body, { status: 400 });
  }

  const result = await createRequest(input);
  if (!result.success) {
    const body: ErrorResponse = {
      error: "Invalid request.",
      fieldErrors: z.flattenError(result.error).fieldErrors,
    };
    return Response.json(body, { status: 400 });
  }

  const body: CreatedResponse = { request: result.request };
  return Response.json(body, { status: 201 });
}

function tooLarge() {
  const body: ErrorResponse = { error: "Body must be 10 KB or smaller." };
  return Response.json(body, { status: 413 });
}
