// Prints a timeline of a recording, and answers a question about it. Run it
// with `pnpm video <file> [--every n] [--ask "<question>"]`, which is:
//   node --env-file-if-exists=.env.local --import tsx cli/video.ts
//
// It runs as plain Node, outside Next.js, where src/lib/config.ts can't load,
// so it reads ANTHROPIC_API_KEY itself. It needs ffmpeg and ffprobe.
import { parseArgs } from "node:util";

import { createAnthropic } from "@ai-sdk/anthropic";
import { wrapLanguageModel } from "ai";

import { costOf, type Usage } from "../src/lib/providers";
import {
  askRecording,
  clock,
  describeFrames,
  duration,
  EVERY,
  extractFrames,
  LIMIT,
  summarize,
} from "../src/lib/video";

const MODEL = "claude-haiku-5-5";

async function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      every: { type: "string", default: String(EVERY) },
      ask: { type: "string" },
    },
  });
  const [file, ...rest] = positionals;
  if (!file || rest.length > 0) {
    throw new Error(
      'Usage: pnpm video <file> [--every n] [--ask "<question>"]',
    );
  }
  const every = Number(values.every);
  if (!Number.isFinite(every) || every <= 0) {
    throw new Error("--every must be a number of seconds above 0");
  }
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) throw new Error("Add ANTHROPIC_API_KEY to .env.local.");

  const usage: Usage = { inputTokens: 0, outputTokens: 0 };
  // Counts the tokens of every call, since the functions return only text.
  const model = wrapLanguageModel({
    model: createAnthropic({ apiKey })(MODEL),
    middleware: {
      specificationVersion: "v4",
      async wrapGenerate({ doGenerate }) {
        const result = await doGenerate();
        usage.inputTokens += result.usage.inputTokens.total ?? 0;
        usage.outputTokens += result.usage.outputTokens.total ?? 0;
        return result;
      },
    },
  });

  const length = await duration(file);
  const frames = await extractFrames(file, { every });
  console.log(`${frames.length} frames from ${clock(length)} of video`);
  if (frames.length === LIMIT && length > LIMIT * every) {
    console.log(
      `Only the first ${clock(LIMIT * every)} was read. A larger --every covers more.`,
    );
  }

  const scenes = await describeFrames(frames, model);
  console.log(`\n${await summarize(scenes, model)}`);
  if (values.ask) {
    console.log(`\n${await askRecording(scenes, values.ask, model)}`);
  }
  const [input, output] = [usage.inputTokens, usage.outputTokens].map((n) =>
    n.toLocaleString("en-US"),
  );
  console.log(
    `\n${input} tokens in, ${output} out, $${costOf(MODEL, usage).toFixed(4)}`,
  );
}

main().catch((error: unknown) => {
  console.error(
    `Error: ${error instanceof Error ? error.message : String(error)}`,
  );
  process.exitCode = 1;
});
