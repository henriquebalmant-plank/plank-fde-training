"use server";

import { refresh } from "next/cache";
import { notFound } from "next/navigation";

import { track } from "@/lib/analytics";
import { updateRequestStatus } from "@/lib/requests";

// Public by design until sign-in exists (WB-21): anyone can change a status.

/** Sets a request's status, then reruns the page so it shows the new one. */
export async function setStatus(id: string, status: string): Promise<void> {
  const result = await updateRequestStatus(id, status);
  if (!result.success) {
    // notFound throws, so nothing after it runs.
    if (result.reason === "not-found") notFound();
    // The buttons only offer valid statuses, so this means a forged request:
    // leave the request as it was.
    return;
  }

  const { request } = result;
  await track("request_status_changed", {
    requestId: request.id,
    team: request.team,
    status: request.status,
  });

  refresh();
}
