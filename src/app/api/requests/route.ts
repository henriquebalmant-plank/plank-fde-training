// A viewer can list requests, and an agent can create them.

import { connection } from "next/server";
import { z } from "zod";

import { authorized } from "@/lib/current-user";
import { readBody } from "@/lib/read-body";
import { createRequest, listRequests } from "@/lib/requests";

import type { CreatedResponse, ErrorResponse, ListResponse } from "./types";

/** Largest POST body accepted, in bytes. */
const MAX_BODY_BYTES = 10 * 1024;

export async function GET(request: Request) {
  // With Cache Components on, a handler that touches no request data is
  // prerendered at build time. The list changes, so wait for the request.
  await connection();
  const access = await authorized(request, "viewer");
  if ("response" in access) return access.response;

  const body: ListResponse = { requests: await listRequests() };
  return Response.json(body, { headers: { "Cache-Control": "no-store" } });
}

export async function POST(request: Request) {
  const access = await authorized(request, "agent");
  if ("response" in access) return access.response;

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

function tooLarge() {
  const body: ErrorResponse = { error: "Body must be 10 KB or smaller." };
  return Response.json(body, { status: 413 });
}
