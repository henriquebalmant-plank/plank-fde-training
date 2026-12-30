"use server";

import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { refresh } from "next/cache";
import { notFound } from "next/navigation";
import { after } from "next/server";

import { withActor } from "@/lib/actor";
import { track } from "@/lib/analytics";
import { config } from "@/lib/config";
import { requireUser } from "@/lib/current-user";
import { query } from "@/lib/db";
import { voyage } from "@/lib/embeddings";
import { investigate } from "@/lib/investigate";
import { customerSections } from "@/lib/knowledge-tools";
import { modelFor } from "@/lib/models";
import { MAX_QUESTION, type RecordingAnswer } from "@/lib/recording-model";
import { getRecording, saveRecording } from "@/lib/recordings";
import { saveReport } from "@/lib/reports";
import { getRequest, updateRequestStatus } from "@/lib/requests";
import { withTrace } from "@/lib/tracing";
import {
  askRecording,
  describeFrames,
  duration,
  extractFrames,
  summarize,
} from "@/lib/video";

// For agents: a Server Action is a public endpoint, whatever page shows it, and
// an investigation or a question spends on the provider's key. The model calls
// and the stored web pages carry the user's id. The agent's step, dollar and
// time limits bound what one investigation can cost, and MAX_QUESTION bounds a
// question.

/** Sets a request's status, then reruns the page so it shows the new one. */
export async function setStatus(id: string, status: string): Promise<void> {
  await requireUser("agent");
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
  const user = await requireUser("agent");
  const request = await getRequest(id);
  if (!request) notFound();

  const investigation = await withTrace(
    { caller: user.id, name: "investigate" },
    () =>
      // Every tool checks the role of the person who asked.
      withActor({ role: user.role, user: user.id }, () =>
        investigate(
          `${request.title}\n\n${request.details}`,
          modelFor("research"),
          {
            knowledge: {
              db: query,
              embedder: voyage(config.voyageApiKey),
              sections: customerSections,
            },
            cache: { caller: user.id, background: after },
          },
        ),
      ),
  );
  const { dollars } = await saveReport(request.id, investigation);
  await track("request_investigated", { requestId: request.id, dollars });

  refresh();
}

/**
 * Reads an uploaded video frame by frame, files the notes on the request, then
 * reruns the page so it shows the timeline. The video itself is not kept.
 */
export async function attachRecording(
  id: string,
  formData: FormData,
): Promise<void> {
  const user = await requireUser("agent");
  // The page only offers the upload on your machine, so this means a forged
  // request: Vercel has no ffmpeg and stops request bodies at 4.5 MB.
  if (config.environment !== "local") return;
  const request = await getRequest(id);
  if (!request) notFound();
  const file = formData.get("recording");
  if (!(file instanceof File) || file.size === 0) return;
  if (!file.type.startsWith("video/")) return;

  const directory = await mkdtemp(join(tmpdir(), "workbot-recording-"));
  try {
    // Never the uploaded name, which could point outside the directory.
    const path = join(directory, "recording");
    await writeFile(path, Buffer.from(await file.arrayBuffer()));

    const seconds = await duration(path);
    const frames = await extractFrames(path);
    const { scenes, summary } = await withTrace(
      { caller: user.id, name: "recording" },
      async () => {
        const model = modelFor("read");
        const scenes = await describeFrames(frames, model);
        return { scenes, summary: await summarize(scenes, model) };
      },
    );
    await saveRecording(request.id, {
      name: file.name,
      seconds,
      scenes,
      summary,
    });
    await track("recording_attached", { requestId: request.id, seconds });
  } finally {
    await rm(directory, { recursive: true, force: true });
  }

  refresh();
}

/** Answers a question from a recording's stored notes, for useActionState. */
export async function askAboutRecording(
  recordingId: string,
  state: RecordingAnswer | undefined,
  formData: FormData,
): Promise<RecordingAnswer | undefined> {
  const user = await requireUser("agent");
  const value = formData.get("question");
  const question = typeof value === "string" ? value.trim() : "";
  // The form enforces both limits, so this means a forged request.
  if (question === "" || question.length > MAX_QUESTION) return state;
  const recording = await getRecording(recordingId);
  if (!recording) notFound();

  const answer = await withTrace({ caller: user.id, name: "recording" }, () =>
    askRecording(recording.scenes, question, modelFor("read")),
  );
  return { question, answer };
}
