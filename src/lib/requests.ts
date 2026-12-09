import "server-only";

import { io } from "next/cache";
import { z } from "zod";

import {
  NewRequestSchema,
  STATUSES,
  type NewRequestInput,
  type RequestFilter,
  type WorkRequest,
} from "@/lib/request-model";

// Requests live in memory until Day 5 moves them to Postgres. The list hangs
// off globalThis so every route in one server process shares it (a
// module-level array would give each route bundle its own copy). A restart or
// a new deployment empties it, and each serverless instance has its own.
const store = globalThis as typeof globalThis & {
  __workbotRequests?: WorkRequest[];
};

// Until Postgres and sign-in arrive, cap the list so repeated submissions
// cannot grow server memory without bound; the oldest requests drop off.
export const MAX_STORED_REQUESTS = 1000;

function allRequests(): WorkRequest[] {
  store.__workbotRequests ??= [];
  return store.__workbotRequests;
}

export type CreateRequestResult =
  | { success: true; request: WorkRequest }
  | { success: false; error: z.ZodError<NewRequestInput> };

/** Validates the input and, if it is valid, stores it as a new open request. */
export async function createRequest(
  input: unknown,
): Promise<CreateRequestResult> {
  const parsed = NewRequestSchema.safeParse(input);
  if (!parsed.success) return { success: false, error: parsed.error };

  const request: WorkRequest = {
    ...parsed.data,
    id: crypto.randomUUID(),
    status: "open",
    createdAt: new Date().toISOString(),
  };
  const requests = allRequests();
  requests.unshift(request);
  requests.length = Math.min(requests.length, MAX_STORED_REQUESTS);
  return { success: true, request };
}

/** Every request matching the filter (all of them by default), newest first. */
export async function listRequests(
  filter: RequestFilter = {},
): Promise<WorkRequest[]> {
  // Mark this as request-time data, so a page that lists requests prerenders
  // its Suspense fallback instead of a list frozen at build time.
  await io();
  const { team, status } = filter;
  return allRequests().filter(
    (request) =>
      (!team || request.team === team) &&
      (!status || request.status === status),
  );
}

/** The request with this id, or undefined when there is none. */
export async function getRequest(id: string): Promise<WorkRequest | undefined> {
  // Request-time data, like listRequests().
  await io();
  return allRequests().find((request) => request.id === id);
}

const StatusSchema = z.enum(STATUSES);

export type UpdateRequestStatusResult =
  | { success: true; request: WorkRequest }
  | { success: false; reason: "invalid-status" | "not-found" };

/** Checks the status against the schema and, if it is valid, sets it on the request. */
export async function updateRequestStatus(
  id: string,
  status: unknown,
): Promise<UpdateRequestStatusResult> {
  const parsed = StatusSchema.safeParse(status);
  if (!parsed.success) return { success: false, reason: "invalid-status" };

  const request = allRequests().find((stored) => stored.id === id);
  if (!request) return { success: false, reason: "not-found" };

  request.status = parsed.data;
  return { success: true, request: { ...request } };
}
