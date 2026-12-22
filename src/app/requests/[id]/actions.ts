"use server";

import { refresh } from "next/cache";
import { notFound } from "next/navigation";

import { track } from "@/lib/analytics";
import { chromeBrowser } from "@/lib/browser-agent";
import { chatModel } from "@/lib/chat";
import { config } from "@/lib/config";
import { query } from "@/lib/db";
import { voyage } from "@/lib/embeddings";
import { investigate } from "@/lib/investigate";
import { saveReport } from "@/lib/reports";
import { getRequest, updateRequestStatus } from "@/lib/requests";

// Public by design until sign-in exists (WB-21): anyone can change a status
// or start an investigation, which spends on the provider's key. The agents'
// step, dollar and time limits bound what one investigation can cost.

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

/**
 * Researches the request, files the report on it, then reruns the page so it
 * shows the new one. Takes minutes: the page's maxDuration covers it.
 */
export async function investigateRequest(id: string): Promise<void> {
  const request = await getRequest(id);
  if (!request) notFound();

  const investigation = await investigate(
    `${request.title}\n\n${request.details}`,
    { analyst: chatModel(), specialist: chatModel("small") },
    {
      knowledge: { db: query, embedder: voyage(config.voyageApiKey) },
      browser: chromeBrowser,
    },
  );
  const { dollars } = await saveReport(request.id, investigation);
  await track("request_investigated", { requestId: request.id, dollars });

  refresh();
}
