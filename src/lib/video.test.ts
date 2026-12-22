// Needs ffmpeg and ffprobe, which draw the recordings; calls no model API.
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { MockLanguageModelV4 } from "ai/test";
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  test,
  vi,
} from "vitest";

import {
  askRecording,
  clock,
  describeFrames,
  duration,
  extractFrames,
  summarize,
  type Frame,
} from "./video";

let folder: string;
const at = (name: string) => join(folder, name);

/** Draws a recording with one of ffmpeg's test sources. */
const draw = (name: string, source: string) =>
  execFileSync("ffmpeg", [
    ...["-v", "error", "-f", "lavfi", "-i", source],
    ...["-c:v", "mpeg4", at(name)],
  ]);

beforeAll(() => {
  folder = mkdtempSync(join(tmpdir(), "video-"));
  draw("pattern.mp4", "testsrc=duration=5:size=320x240:rate=25");
  draw("wide.mp4", "testsrc=duration=1:size=1600x900:rate=25");
});
afterAll(() => rmSync(folder, { recursive: true, force: true }));
afterEach(() => vi.unstubAllEnvs());

/** A PNG's width and height, from its header. */
const sizeOf = ({ png }: Frame) => [png.readUInt32BE(16), png.readUInt32BE(20)];

describe("extractFrames", () => {
  test("takes a PNG every 2 seconds from the start", async () => {
    const frames = await extractFrames(at("pattern.mp4"));
    expect(frames.map((frame) => frame.at)).toEqual([0, 2, 4]);
    for (const { png } of frames) {
      expect(png.subarray(1, 4).toString()).toBe("PNG");
      // Each is one whole PNG: it ends with the closing IEND chunk.
      expect(png.subarray(-8, -4).toString()).toBe("IEND");
    }
  });

  test("shows what is on screen at the frame's time", async () => {
    // Black for the first 2.5 seconds, then white.
    draw(
      "switch.mp4",
      "color=black:s=64x64:r=25:d=2.5[a];color=white:s=64x64:r=25:d=2.5[b];[a][b]concat",
    );
    const [first, second, third] = await extractFrames(at("switch.mp4"));
    expect(second.png.equals(first.png)).toBe(true);
    expect(third.png.equals(first.png)).toBe(false);
  });

  test("takes them as often as asked, up to the limit", async () => {
    const file = at("pattern.mp4");
    const times = async (options: { every?: number; limit?: number }) =>
      (await extractFrames(file, options)).map((frame) => frame.at);
    expect(await times({ every: 1 })).toEqual([0, 1, 2, 3, 4]);
    expect(await times({ every: 0.5, limit: 3 })).toEqual([0, 0.5, 1]);
  });

  test("scales a 1600-pixel-wide recording to 1024, and enlarges none", async () => {
    const [wide] = await extractFrames(at("wide.mp4"));
    expect(sizeOf(wide)).toEqual([1024, 576]);
    const [small] = await extractFrames(at("pattern.mp4"));
    expect(sizeOf(small)).toEqual([320, 240]);
  });

  test.each([{ every: 0 }, { every: NaN }, { limit: 0 }, { limit: 1.5 }])(
    "rejects %o",
    async (options) => {
      await expect(extractFrames(at("pattern.mp4"), options)).rejects.toThrow(
        "must be a",
      );
    },
  );
});

describe("duration", () => {
  test("reads the length in seconds", async () => {
    expect(await duration(at("pattern.mp4"))).toBeCloseTo(5, 1);
  });

  test("reads it from a recording that doesn't state it", async () => {
    // Written to a pipe, like a browser's recording, so ffmpeg can't go back
    // to fill in the length.
    const stream = execFileSync("ffmpeg", [
      ...["-v", "error", "-i", at("pattern.mp4"), "-c", "copy"],
      ...["-f", "matroska", "pipe:1"],
    ]);
    writeFileSync(at("stream.mkv"), stream);
    expect(await duration(at("stream.mkv"))).toBeCloseTo(5, 0);
  });
});

describe.each([
  ["ffmpeg", extractFrames],
  ["ffprobe", duration],
])("%s failures", (command, read: (file: string) => Promise<unknown>) => {
  test("a file that isn't a recording is a clear error", async () => {
    writeFileSync(at("notes.mp4"), "not a video");
    await expect(read(at("notes.mp4"))).rejects.toThrow(
      `${command} could not read the recording`,
    );
    await expect(read(at("missing.mp4"))).rejects.toThrow(
      "No such file or directory",
    );
  });

  test("a missing binary is a clear error", async () => {
    vi.stubEnv("PATH", folder);
    await expect(read(at("pattern.mp4"))).rejects.toThrow(
      `${command} is not installed`,
    );
  });
});

/** A model that gives these answers in order, objects as JSON. */
const answering = (...answers: unknown[]) =>
  new MockLanguageModelV4({
    doGenerate: answers.map((answer) => ({
      content: [
        {
          type: "text" as const,
          text: typeof answer === "string" ? answer : JSON.stringify(answer),
        },
      ],
      finishReason: { unified: "stop" as const, raw: undefined },
      usage: {
        inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 },
        outputTokens: { total: 1, text: 1, reasoning: 0 },
      },
      warnings: [],
    })),
  });

/** The parts of the user message on the model's nth call. */
function partsOf(model: MockLanguageModelV4, call = 0) {
  const user = model.doGenerateCalls[call].prompt.find(
    (message) => message.role === "user",
  );
  return user?.content ?? [];
}

describe("describeFrames", () => {
  const frames = [0, 2, 4, 6].map((at) => ({ at, png: Buffer.from("png") }));
  const note = (frame: number, text: string) => ({ frame, text });

  test("sends the frames in batches, each after its time", async () => {
    const model = answering(
      // Out of order: the numbers decide.
      { frames: [note(2, "B"), note(1, "A"), note(3, "C")] },
      { frames: [note(1, "D")] },
    );
    expect(await describeFrames(frames, model, { batch: 3 })).toEqual([
      { at: 0, text: "A" },
      { at: 2, text: "B" },
      { at: 4, text: "C" },
      { at: 6, text: "D" },
    ]);

    expect(model.doGenerateCalls).toHaveLength(2);
    const parts = partsOf(model);
    expect(parts.filter((part) => part.type === "file")).toHaveLength(3);
    expect(parts.slice(0, 4)).toMatchObject([
      { type: "text", text: "Frame 1 at 0:00" },
      { type: "file", mediaType: "image/png" },
      { type: "text", text: "Frame 2 at 0:02" },
      { type: "file", mediaType: "image/png" },
    ]);
    expect(partsOf(model, 1)[0]).toMatchObject({ text: "Frame 1 at 0:06" });
  });

  test("sends 8 frames per call unless told", async () => {
    const nine = Array.from({ length: 9 }, (_, i) => ({ ...frames[0], at: i }));
    const notes = nine.map((_, i) => note(i + 1, "Same"));
    const model = answering({ frames: notes }, { frames: notes });
    await describeFrames(nine, model);
    const files = (call: number) =>
      partsOf(model, call).filter((part) => part.type === "file").length;
    expect([files(0), files(1)]).toEqual([8, 1]);
  });

  test("a frame the model skipped is an error with its time", async () => {
    const model = answering({ frames: [note(1, "A"), note(3, "C")] });
    await expect(describeFrames(frames.slice(0, 3), model)).rejects.toThrow(
      "0:02",
    );
  });
});

const scenes = [
  { at: 0, text: "A login page" },
  { at: 62, text: "An error: Card declined" },
];
const notes = [
  { time: "0:00", shows: "A login page" },
  { time: "1:02", shows: "An error: Card declined" },
];

test("summarize writes the timeline from the notes", async () => {
  const timeline = "0:00-1:02 A login page\n1:02-1:02 The card is declined";
  const model = answering(`${timeline}\n`);
  expect(await summarize(scenes, model)).toBe(timeline);
  expect(partsOf(model)).toMatchObject([
    { type: "text", text: JSON.stringify({ frames: notes }) },
  ]);
});

test("askRecording answers from the notes, without the frames", async () => {
  const answer = 'The second scene, at 1:02, says "Card declined".';
  const model = answering(answer);
  const question = "What went wrong?";
  expect(await askRecording(scenes, question, model)).toBe(answer);
  expect(partsOf(model)).toMatchObject([
    { type: "text", text: JSON.stringify({ frames: notes, question }) },
  ]);
});

test.each([
  [0, "0:00"],
  [9.9, "0:09"],
  [65, "1:05"],
  [600, "10:00"],
])("clock(%d) is %s", (seconds, text) => {
  expect(clock(seconds)).toBe(text);
});
