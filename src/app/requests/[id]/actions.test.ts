import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { dirname } from "node:path";

import { after } from "next/server";
import { beforeEach, describe, expect, test, vi } from "vitest";

import { currentActor } from "@/lib/actor";
import { signInAs } from "@/lib/fixtures/signed-in";
import type { User } from "@/lib/auth";
import { modelCall, takeTraces } from "@/lib/fixtures/traces";
import { MAX_QUESTION } from "@/lib/recording-model";
import { listRecordings, saveRecording } from "@/lib/recordings";
import { latestReport } from "@/lib/reports";
import { createRequest, listRequests } from "@/lib/requests";

import {
  askAboutRecording,
  attachRecording,
  investigateRequest,
  setStatus,
} from "./actions";
import { query } from "@/lib/db";

// Keep the rest of next/cache (requests.ts uses io) and mock only refresh.
const { refresh, notFound } = vi.hoisted(() => ({
  refresh: vi.fn(),
  // The real notFound throws a NEXT_HTTP_ERROR_FALLBACK error; so does this.
  notFound: vi.fn(() => {
    throw new Error("NEXT_NOT_FOUND");
  }),
}));
vi.mock("next/cache", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/cache")>()),
  refresh,
}));
vi.mock("next/navigation", () => ({ notFound }));
vi.mock("next/headers", async () => {
  const fixture = await import("@/lib/fixtures/signed-in");
  return fixture.nextHeaders;
});
const { track } = vi.hoisted(() => ({ track: vi.fn() }));
vi.mock("@/lib/analytics", () => ({ track }));
// The agent has its own tests; here only what goes in and comes out.
const { investigate } = vi.hoisted(() => ({ investigate: vi.fn() }));
vi.mock("@/lib/investigate", () => ({ investigate }));
vi.mock("@/lib/models", () => ({
  modelFor: (task: string) => `${task} model`,
}));
// video.ts has its own tests, which need ffmpeg.
const video = vi.hoisted(() => ({
  extractFrames: vi.fn(),
  duration: vi.fn(),
  describeFrames: vi.fn(),
  summarize: vi.fn(),
  askRecording: vi.fn(),
}));
vi.mock("@/lib/video", () => video);
const { config } = vi.hoisted(() => ({
  config: { environment: "local", databaseUrl: "memory://", customer: "acme" },
}));
vi.mock("@/lib/config", () => ({ config }));

/** Who the actions run as. */
let user: User;

async function storedRequestId(): Promise<string> {
  const result = await createRequest({
    title: "New laptop",
    details: "My laptop no longer charges.",
    team: "operations",
  });
  if (!result.success) throw new Error("setup failed");
  return result.request.id;
}

beforeEach(async () => {
  user = await signInAs("agent");
  // Start every test with an empty table.
  await query("delete from requests");
  refresh.mockClear();
  notFound.mockClear();
  track.mockClear();
  investigate.mockReset();
  for (const mock of Object.values(video)) mock.mockReset();
  config.environment = "local";
});

describe("setStatus", () => {
  test("changes the stored status and refreshes the page", async () => {
    const id = await storedRequestId();

    await setStatus(id, "in_progress");

    const [request] = await listRequests();
    expect(request.status).toBe("in_progress");
    expect(refresh).toHaveBeenCalledOnce();
    expect(track).toHaveBeenCalledExactlyOnceWith("request_status_changed", {
      requestId: id,
      team: "operations",
      status: "in_progress",
    });
  });

  test("leaves the request unchanged when the status is invalid", async () => {
    const id = await storedRequestId();

    await setStatus(id, "archived");

    const [request] = await listRequests();
    expect(request.status).toBe("open");
    expect(refresh).not.toHaveBeenCalled();
    expect(track).not.toHaveBeenCalled();
  });

  test("shows not found for an unknown id", async () => {
    await expect(setStatus(crypto.randomUUID(), "done")).rejects.toThrow(
      "NEXT_NOT_FOUND",
    );

    expect(notFound).toHaveBeenCalledOnce();
    expect(refresh).not.toHaveBeenCalled();
  });
});

describe("investigateRequest", () => {
  const findings = [
    { fact: "A new one costs $1,200", source: "https://example.com" },
  ];

  test("files the report on the request and refreshes the page", async () => {
    const id = await storedRequestId();
    investigate.mockResolvedValue({
      report: "Replace it.",
      findings,
      total: 0.03,
    });

    await investigateRequest(id);

    const [question, model, options] = investigate.mock.calls[0];
    expect(question).toContain("New laptop");
    expect(question).toContain("My laptop no longer charges.");
    expect(model).toBe("research model");
    // Only what a customer may read, and browse_site's own public browser.
    expect(options.knowledge.sections).toEqual(["faq", "policies"]);
    expect(options).not.toHaveProperty("browser");
    expect(options.cache).toEqual({ caller: user.id, background: after });
    expect(await latestReport(id)).toMatchObject({
      report: "Replace it.",
      findings,
      dollars: 0.03,
    });
    expect(track).toHaveBeenCalledExactlyOnceWith("request_investigated", {
      requestId: id,
      dollars: 0.03,
    });
    expect(refresh).toHaveBeenCalledOnce();
  });

  test("runs the tools as the person who asked", async () => {
    const id = await storedRequestId();
    investigate.mockImplementation(async () => {
      // After a wait too, as every tool call is.
      await Promise.resolve();
      const { role, user } = currentActor();
      return { report: `${role} ${user}`, findings, total: 0 };
    });

    await investigateRequest(id);

    expect((await latestReport(id))?.report).toBe(`agent ${user.id}`);
  });

  test("files nothing when the investigation fails", async () => {
    const id = await storedRequestId();
    investigate.mockRejectedValue(new Error("overloaded"));

    await expect(investigateRequest(id)).rejects.toThrow("overloaded");

    expect(await latestReport(id)).toBeUndefined();
    expect(track).not.toHaveBeenCalled();
    expect(refresh).not.toHaveBeenCalled();
  });

  test("shows not found for an unknown id, without a run", async () => {
    await expect(investigateRequest(crypto.randomUUID())).rejects.toThrow(
      "NEXT_NOT_FOUND",
    );

    expect(investigate).not.toHaveBeenCalled();
  });
});

const scenes = [
  { at: 0, text: "A printer" },
  { at: 2, text: "An open lid" },
];

describe("attachRecording", () => {
  const summary = "0:00-0:04: A printer.";
  const clip = () =>
    new File(["video bytes"], "../../station-4.mp4", { type: "video/mp4" });

  function upload(file?: File | string): FormData {
    const formData = new FormData();
    if (file !== undefined) formData.set("recording", file);
    return formData;
  }

  test("reads the file, files the timeline and removes the file", async () => {
    const id = await storedRequestId();
    let path = "";
    video.duration.mockImplementation(async (file: string) => {
      path = file;
      expect(await readFile(file, "utf8")).toBe("video bytes");
      return 4.2;
    });
    video.extractFrames.mockResolvedValue(["frame"]);
    video.describeFrames.mockResolvedValue(scenes);
    video.summarize.mockResolvedValue(summary);

    await attachRecording(id, upload(clip()));

    expect(video.extractFrames).toHaveBeenCalledExactlyOnceWith(path);
    expect(video.describeFrames).toHaveBeenCalledExactlyOnceWith(
      ["frame"],
      "read model",
    );
    expect(video.summarize).toHaveBeenCalledExactlyOnceWith(
      scenes,
      "read model",
    );
    expect(await listRecordings(id)).toMatchObject([
      { name: "../../station-4.mp4", seconds: 4.2, scenes, summary },
    ]);
    expect(path).not.toContain("station-4");
    expect(existsSync(dirname(path))).toBe(false);
    expect(track).toHaveBeenCalledExactlyOnceWith("recording_attached", {
      requestId: id,
      seconds: 4.2,
    });
    expect(refresh).toHaveBeenCalledOnce();
  });

  test("removes the file and saves nothing when reading fails", async () => {
    const id = await storedRequestId();
    let path = "";
    video.duration.mockImplementation(async (file: string) => {
      path = file;
      throw new Error("not a video");
    });

    await expect(attachRecording(id, upload(clip()))).rejects.toThrow(
      "not a video",
    );

    expect(path).not.toBe("");
    expect(existsSync(dirname(path))).toBe(false);
    expect(await listRecordings(id)).toEqual([]);
    expect(track).not.toHaveBeenCalled();
    expect(refresh).not.toHaveBeenCalled();
  });

  test.each([
    ["no file", undefined],
    ["text", "clip.mp4"],
    ["an empty file", new File([], "a.mp4", { type: "video/mp4" })],
    ["another type", new File(["a"], "a.pdf", { type: "application/pdf" })],
  ])("reads nothing when given %s", async (_, file) => {
    await attachRecording(await storedRequestId(), upload(file));

    expect(video.duration).not.toHaveBeenCalled();
    expect(refresh).not.toHaveBeenCalled();
  });

  test("reads nothing on Vercel", async () => {
    config.environment = "production";

    await attachRecording(await storedRequestId(), upload(clip()));

    expect(video.duration).not.toHaveBeenCalled();
  });

  test("shows not found for an unknown id", async () => {
    await expect(
      attachRecording(crypto.randomUUID(), upload(clip())),
    ).rejects.toThrow("NEXT_NOT_FOUND");

    expect(video.duration).not.toHaveBeenCalled();
  });
});

describe("askAboutRecording", () => {
  function ask(question: string): FormData {
    const formData = new FormData();
    formData.set("question", question);
    return formData;
  }

  test("answers from the stored scenes", async () => {
    const { id } = await saveRecording(await storedRequestId(), {
      name: "station-4.mp4",
      seconds: 4,
      scenes,
      summary: "",
    });
    video.askRecording.mockResolvedValue("At 0:02.");

    expect(
      await askAboutRecording(id, undefined, ask(" When does it open? ")),
    ).toEqual({ question: "When does it open?", answer: "At 0:02." });
    expect(video.askRecording).toHaveBeenCalledExactlyOnceWith(
      scenes,
      "When does it open?",
      "read model",
    );
  });

  test.each([" ", "a".repeat(MAX_QUESTION + 1)])(
    "keeps the last answer when the question is empty or too long",
    async (question) => {
      const last = { question: "Q", answer: "A" };

      expect(await askAboutRecording("1", last, ask(question))).toBe(last);
      expect(video.askRecording).not.toHaveBeenCalled();
    },
  );

  test("shows not found for an unknown recording", async () => {
    await expect(
      askAboutRecording("999999", undefined, ask("When?")),
    ).rejects.toThrow("NEXT_NOT_FOUND");
  });
});

describe("model calls are recorded under the user", () => {
  const call = (name: string) => ({ caller: user.id, name, prompt: null });

  test("an investigation's", async () => {
    investigate.mockImplementation(async () => {
      await modelCall();
      return { report: "Replace it.", findings: [], total: 0 };
    });
    await investigateRequest(await storedRequestId());
    expect(await takeTraces()).toEqual([call("investigate")]);
  });

  test("a recording's, and a question's about it", async () => {
    const id = await storedRequestId();
    video.duration.mockResolvedValue(4);
    video.extractFrames.mockResolvedValue(["frame"]);
    video.describeFrames.mockImplementation(async () => {
      await modelCall();
      return scenes;
    });
    video.summarize.mockImplementation(async () => {
      await modelCall();
      return "A printer.";
    });
    const upload = new FormData();
    upload.set("recording", new File(["a"], "a.mp4", { type: "video/mp4" }));
    await attachRecording(id, upload);
    expect(await takeTraces()).toEqual([call("recording"), call("recording")]);

    video.askRecording.mockImplementation(async () => {
      await modelCall();
      return "At 0:02.";
    });
    const [recording] = await listRecordings(id);
    const question = new FormData();
    question.set("question", "When?");
    await askAboutRecording(recording.id, undefined, question);
    expect(await takeTraces()).toEqual([call("recording")]);
  });
});
