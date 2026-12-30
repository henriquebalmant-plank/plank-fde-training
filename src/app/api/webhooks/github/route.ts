// GitHub calls this when an issue changes. The signature is its sign-in: only
// GitHub and this app know the secret.

import { z } from "zod";

import { config } from "@/lib/config";
import { query } from "@/lib/db";
import { readBytes } from "@/lib/read-body";
import { dropTicket, receiveTicket } from "@/lib/tickets";
import { fromIssue } from "@/lib/unified";
import { isSigned } from "@/lib/webhook-signature";

import {
  IssueEventSchema,
  type ErrorResponse,
  type ReceivedResponse,
} from "./types";

/**
 * Largest POST body accepted, in bytes. An issue's text has up to 65,536
 * characters, and JSON can escape each one as six bytes.
 */
const MAX_BODY_BYTES = 1024 * 1024;

export async function POST(request: Request) {
  const { repo, webhookSecret } = config.github;
  if (!webhookSecret) return refuse(401, "Invalid signature.");

  // The signature covers the bytes as they came, so check it before parsing.
  const bytes = await readBytes(request, MAX_BODY_BYTES);
  if (bytes === null) return refuse(413, "Body must be 1 MB or smaller.");
  const signature = request.headers.get("x-hub-signature-256");
  if (!isSigned(webhookSecret, bytes, signature)) {
    return refuse(401, "Invalid signature.");
  }

  // Such as the ping that GitHub sends when the webhook is made.
  if (request.headers.get("x-github-event") !== "issues") return ignored();

  let input: unknown;
  try {
    input = JSON.parse(bytes.toString("utf8"));
  } catch {
    return refuse(400, "Body must be JSON.");
  }
  const parsed = IssueEventSchema.safeParse(input);
  if (!parsed.success) {
    const { formErrors, fieldErrors } = z.flattenError(parsed.error);
    return refuse(400, formErrors[0] ?? "Not an issue event.", fieldErrors);
  }

  // GitHub's names ignore case.
  const { action, repository, issue } = parsed.data;
  if (repository.full_name.toLowerCase() !== repo?.toLowerCase()) {
    return ignored();
  }

  const ticket = fromIssue(repo, issue);
  let outcome: ReceivedResponse["outcome"];
  if (action === "deleted") {
    // An older delivery that arrives after this one brings the row back, until
    // the nightly reconciliation drops it.
    await dropTicket(query, ticket.id);
    outcome = "deleted";
  } else {
    outcome = (await receiveTicket(query, ticket)) ? "stored" : "stale";
  }
  const body: ReceivedResponse = { id: ticket.id, outcome };
  return Response.json(body);
}

const ignored = () => new Response(null, { status: 204 });

function refuse(
  status: 400 | 401 | 413,
  error: string,
  fieldErrors?: ErrorResponse["fieldErrors"],
) {
  const body: ErrorResponse = { error, fieldErrors };
  return Response.json(body, { status });
}
