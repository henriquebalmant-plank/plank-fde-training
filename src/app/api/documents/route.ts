// For agents: a call files a document and spends on the Anthropic key. The size
// and output limits bound what one call can cost.

import { z } from "zod";

import { track } from "@/lib/analytics";
import { authorized } from "@/lib/current-user";
import { MAX_DOCUMENT_BYTES } from "@/lib/document-model";
import { fromUpload, ingest } from "@/lib/documents-store";
import type { Source } from "@/lib/extract";
import { modelFor } from "@/lib/models";
import { readBody, readBytes } from "@/lib/read-body";
import { withTrace } from "@/lib/tracing";
import { isPublic } from "@/lib/web";

import {
  PostRequestSchema,
  type CreatedResponse,
  type ErrorResponse,
} from "./types";

/** Seconds one call may take: it makes at least two model calls. */
export const maxDuration = 120;

/** A 4 MB file plus the form around it. */
const MAX_FORM_BYTES = MAX_DOCUMENT_BYTES + 16 * 1024;
/**
 * Largest JSON body accepted, in bytes: 20,000 characters fit even when JSON
 * escapes each one as six bytes (\u00e9).
 */
const MAX_JSON_BYTES = 128 * 1024;

type Input = { source: Source; name: string };

export async function POST(request: Request) {
  const access = await authorized(request, "agent");
  if ("response" in access) return access.response;

  const type = request.headers.get("content-type") ?? "";
  const isForm = /^multipart\/form-data\b/i.test(type);

  // Reject an oversized body before reading it. The header can be missing
  // or wrong (chunked uploads), so the read itself also stops at the limit.
  const header = request.headers.get("content-length");
  if (header !== null) {
    if (!/^\d+$/.test(header)) return badRequest("Invalid Content-Length.");
    if (Number(header) > (isForm ? MAX_FORM_BYTES : MAX_JSON_BYTES)) {
      return tooLarge(isForm);
    }
  }

  const input = isForm
    ? await readForm(request, type)
    : await readJson(request);
  if (input instanceof Response) return input;

  const { request: created, document } = await withTrace(
    { caller: "api", name: "documents" },
    () => ingest(input.source, input.name, modelFor("extract")),
  );
  await track("request_submitted", {
    requestId: created.id,
    team: created.team,
    priority: created.priority,
    channel: "api",
    document: document.type,
    toReview: document.review.length,
  });

  const body: CreatedResponse = {
    request: created,
    document: { ...document, createdAt: document.createdAt.toISOString() },
  };
  return Response.json(body, { status: 201 });
}

/** The file in the form's `document` field, or the refusal to send. */
async function readForm(
  request: Request,
  type: string,
): Promise<Input | Response> {
  const bytes = await readBytes(request, MAX_FORM_BYTES);
  if (bytes === null) return tooLarge(true);

  let form: FormData;
  try {
    form = await new Response(bytes, {
      headers: { "Content-Type": type },
    }).formData();
  } catch {
    return badRequest("Body must be valid form data.");
  }

  const upload = await fromUpload(form.get("document"));
  if (!("refused" in upload)) return upload;
  switch (upload.refused) {
    case "size":
      return tooLarge(true);
    case "type":
      return badRequest("The document must be a PDF, PNG, JPEG or WebP file.");
    case "missing":
      return badRequest("Attach a file as document.");
  }
}

/** The text or the address in a JSON body, or the refusal to send. */
async function readJson(request: Request): Promise<Input | Response> {
  const text = await readBody(request, MAX_JSON_BYTES);
  if (text === null) return tooLarge(false);

  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return badRequest("Body must be JSON.");
  }

  const parsed = PostRequestSchema.safeParse(json);
  if (!parsed.success) {
    const { formErrors, fieldErrors } = z.flattenError(parsed.error);
    // formErrors explains a body with neither field, or not an object at all.
    return badRequest(formErrors[0] ?? "Invalid document.", fieldErrors);
  }

  const { url } = parsed.data;
  if (url === undefined) {
    return {
      source: { kind: "text", text: parsed.data.text ?? "" },
      name: "Pasted text",
    };
  }
  if (!(await isPublic(url))) {
    const message = "The URL must be a public http or https address.";
    return badRequest("Invalid document.", { url: [message] });
  }
  return { source: { kind: "url", url }, name: url };
}

function badRequest(error: string, fieldErrors?: ErrorResponse["fieldErrors"]) {
  const body: ErrorResponse = { error, fieldErrors };
  return Response.json(body, { status: 400 });
}

function tooLarge(isForm: boolean) {
  const body: ErrorResponse = {
    error: isForm
      ? "The document must be 4 MB or smaller."
      : "Body must be 128 KB or smaller.",
  };
  return Response.json(body, { status: 413 });
}
