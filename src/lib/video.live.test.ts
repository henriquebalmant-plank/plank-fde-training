// Needs the Chrome installed on this machine, ffmpeg and ANTHROPIC_API_KEY.
// Calls the real Anthropic API three times with claude-haiku-5-5, under a cent.
import { execFileSync } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { createAnthropic } from "@ai-sdk/anthropic";
import { chromium } from "playwright-core";
import { afterAll, beforeAll, expect, test } from "vitest";

import {
  askRecording,
  describeFrames,
  extractFrames,
  summarize,
} from "./video";

const LABELS = ["Open the invoice", "Payment declined", "Refund approved"];
const COLORS = ["#1d4ed8", "#b91c1c", "#15803d"];

let folder: string;
beforeAll(async () => {
  folder = await mkdtemp(join(tmpdir(), "video-live-"));
});
afterAll(() => rm(folder, { recursive: true, force: true }));

/** A 9-second recording that shows each label for 3 seconds. */
async function record(): Promise<string> {
  const chrome = await chromium.launch({ channel: "chrome" });
  try {
    const page = await chrome.newPage({
      viewport: { width: 1280, height: 720 },
    });
    for (const [i, label] of LABELS.entries()) {
      await page.setContent(
        `<body style="margin:0;height:100vh;display:grid;place-items:center;background:${COLORS[i]};color:white;font:96px sans-serif">${label}</body>`,
      );
      await page.screenshot({ path: join(folder, `scene-${i}.png`) });
    }
  } finally {
    await chrome.close();
  }
  const file = join(folder, "walk.mp4");
  execFileSync("ffmpeg", [
    ...["-v", "error", "-framerate", "1/3"],
    ...["-i", join(folder, "scene-%d.png")],
    ...["-r", "25", "-pix_fmt", "yuv420p", file],
  ]);
  return file;
}

test("claude-haiku-5-5 reads 3 scenes, writes a timeline and answers", async () => {
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) {
    throw new Error(
      "Add ANTHROPIC_API_KEY to .env.local to run pnpm test:live",
    );
  }
  const model = createAnthropic({ apiKey })("claude-haiku-5-5");

  const frames = await extractFrames(await record());
  expect(frames.map((frame) => frame.at)).toEqual([0, 2, 4, 6, 8]);

  const scenes = await describeFrames(frames, model);
  console.log(scenes);
  // On screen at 0, 2, 4, 6 and 8 seconds.
  for (const [i, label] of [0, 0, 1, 2, 2].entries()) {
    expect(scenes[i].text).toContain(LABELS[label]);
  }

  const timeline = await summarize(scenes, model);
  console.log(timeline);
  expect(timeline).toMatch(/^0:00/);
  // One line per scene: frames that show the same thing are merged.
  const lines = timeline.split("\n");
  expect(lines).toHaveLength(LABELS.length);
  LABELS.forEach((label, i) => expect(lines[i]).toContain(label));

  const answer = await askRecording(
    scenes,
    "Which scene said the payment was declined?",
    model,
  );
  console.log(answer);
  expect(answer).toMatch(/second|scene 2/i);
  expect(answer).toContain("0:04");
});
