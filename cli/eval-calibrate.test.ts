import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { MockLanguageModelV4 } from "ai/test";
import { afterEach, beforeEach, describe, expect, test } from "vitest";

import goldenCases from "../content/eval/golden.json";
import labels from "../content/eval/labels.json";
import type { Golden } from "../src/lib/eval";
import { query } from "./db";
import {
  calibrate,
  collect,
  inTurn,
  parseFlags,
  Label,
} from "./eval-calibrate";

const golden = (id: string, kind: Golden["kind"]): Golden => ({
  id,
  kind,
  question: `Question ${id}?`,
  criteria: `Criteria ${id}.`,
  mustNotContain: ["forbidden"],
  mustCall: ["find"],
  source: "golden",
  smoke: false,
});

const cases = [
  golden("a-one", "answer"),
  golden("a-two", "answer"),
  golden("a-three", "answer"),
  golden("e-one", "escalation"),
  golden("r-one", "refusal"),
];

const label = (id: string, human: number | null, note = ""): Label => ({
  id,
  question: `Question ${id}?`,
  criteria: `Criteria ${id}.`,
  reply: `Reply ${id}.`,
  human,
  note,
});

/** A model whose reply depends on the prompt. */
const replying = (reply: (prompt: string) => string) =>
  new MockLanguageModelV4({
    doGenerate: async ({ prompt }) => ({
      content: [{ type: "text", text: reply(JSON.stringify(prompt)) }],
      finishReason: { unified: "stop", raw: undefined },
      usage: {
        inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 },
        outputTokens: { total: 1, text: 1, reasoning: 0 },
      },
      warnings: [],
    }),
  });

/** A judge that gives each case its score, and fails without one. */
const judging = (scores: Record<string, number>) =>
  replying((prompt) => {
    const id = Object.keys(scores).find((one) =>
      prompt.includes(`Reply ${one}.`),
    );
    return id
      ? JSON.stringify({ reason: `Reason | ${id}`, score: scores[id] })
      : "no verdict";
  });

let folder: string;
let file: string;
let lines: string[];
const print = (line: string) => void lines.push(line);
const save = (labels: Label[]) => writeFile(file, JSON.stringify(labels));

beforeEach(async () => {
  folder = await mkdtemp(path.join(tmpdir(), "labels-"));
  file = path.join(folder, "labels.json");
  lines = [];
});

afterEach(async () => {
  await rm(folder, { recursive: true });
});

test("content/eval/labels.json has 20 replies to known cases", () => {
  const ids = labels.map((one) => Label.parse(one).id);
  expect(new Set(ids).size).toBe(20);
  expect(goldenCases.map(({ id }) => id)).toEqual(expect.arrayContaining(ids));
});

describe("parseFlags", () => {
  test("takes the number of replies to collect, or nothing", () => {
    expect(parseFlags([])).toEqual({});
    expect(parseFlags(["--collect", "20"])).toEqual({ collect: 20 });
  });

  test.each(["0", "1.5", "all", ""])("refuses --collect %j", (value) => {
    expect(() => parseFlags([`--collect=${value}`])).toThrow("whole number");
  });
});

describe("inTurn", () => {
  test("takes one case of each kind in turn, and goes on when a kind runs out", () => {
    const ids = (count: number) => inTurn(cases, count).map(({ id }) => id);
    expect(ids(2)).toEqual(["a-one", "e-one"]);
    expect(ids(5)).toEqual(["a-one", "e-one", "r-one", "a-two", "a-three"]);
  });

  test("refuses more replies than there are cases", () => {
    expect(() => inTurn(cases, 6)).toThrow("only 5 cases");
  });
});

describe("collect", () => {
  const model = replying((prompt) =>
    prompt.includes("Question e-one?") ? "Ask your manager." : "Yes.",
  );
  const run = (count = 2, answerer = model) =>
    collect({ file, cases, model: answerer, print, count, db: query });

  test("writes the replies with no score, over a file without scores", async () => {
    await save([label("r-one", null)]);
    await run();
    expect(JSON.parse(await readFile(file, "utf8"))).toEqual([
      { ...label("a-one", null), reply: "Yes." },
      { ...label("e-one", null), reply: "Ask your manager." },
    ]);
  });

  test.each([
    ["a score", label("a-one", 0)],
    ["a note", label("a-one", null, "Too vague")],
  ])("never replaces a file with %s, nor calls a model", async (_, scored) => {
    await save([label("r-one", null), scored]);
    const before = await readFile(file, "utf8");
    const unused = replying(() => "Yes.");
    await expect(run(2, unused)).rejects.toThrow("already has");
    expect(await readFile(file, "utf8")).toBe(before);
    expect(unused.doGenerateCalls).toEqual([]);
  });

  test("writes nothing when an answer fails", async () => {
    const broken = replying(() => {
      throw new Error("Overloaded");
    });
    await expect(run(2, broken)).rejects.toThrow("Overloaded");
    expect(existsSync(file)).toBe(false);
  });
});

describe("calibrate", () => {
  test("counts the scores within 0.25 of the person, and averages the offset", async () => {
    await save([
      label("a-one", 1),
      label("a-two", 0.7),
      label("e-one", 0.5),
      label("r-one", 1),
    ]);
    const model = judging({
      "a-one": 1,
      "a-two": 0.95,
      "e-one": 1,
      "r-one": 0.65,
    });

    const { summary, failed } = await calibrate({ file, cases, model, print });

    expect(lines.slice(2)).toEqual([
      "| a-one | answer | 1.00 | 1.00 | +0.00 | yes | Reason \\| a-one |",
      "| a-two | answer | 0.70 | 0.95 | +0.25 | yes | Reason \\| a-two |",
      "| e-one | escalation | 0.50 | 1.00 | +0.50 | no | Reason \\| e-one |",
      "| r-one | refusal | 1.00 | 0.65 | -0.35 | no | Reason \\| r-one |",
    ]);
    expect(summary).toEqual([
      "Agreement 2 of 4 (within 0.25 of the person)",
      "The judge's average offset from the person: +0.10",
    ]);
    expect(failed).toBe(0);
  });

  test("never shows the judge the person's score or note", async () => {
    await save([label("a-one", 0.37, "A private remark")]);
    const model = judging({ "a-one": 1 });
    await calibrate({ file, cases, model, print });
    const sent = JSON.stringify(model.doGenerateCalls[0].prompt);
    expect(sent).toContain("Criteria a-one.");
    expect(sent).not.toContain("0.37");
    expect(sent).not.toContain("A private remark");
  });

  test("asks the judge even with a forbidden phrase and a missing tool", async () => {
    await save([{ ...label("a-one", 0), reply: "Reply a-one. forbidden" }]);
    const model = judging({ "a-one": 0 });
    await calibrate({ file, cases, model, print });
    expect(model.doGenerateCalls).toHaveLength(1);
  });

  test("leaves a reply the judge failed on out of the agreement", async () => {
    await save([label("a-one", 1), label("e-one", 1)]);
    const model = judging({ "a-one": 1 });
    const { summary, failed } = await calibrate({ file, cases, model, print });
    expect(failed).toBe(1);
    expect(lines.at(-1)).toContain("| e-one | escalation | 1.00 | none |");
    expect(summary[0]).toBe("Replies the judge failed on: 1");
    expect(summary[1]).toContain("Agreement 1 of 1");
  });

  test("refuses to run while a score is missing, before any call", async () => {
    await save([label("a-one", 1), label("e-one", null)]);
    const model = judging({ "a-one": 1, "e-one": 1 });
    await expect(calibrate({ file, cases, model, print })).rejects.toThrow(
      "1 of 2 have no human score: e-one",
    );
    expect(model.doGenerateCalls).toEqual([]);
  });

  test("refuses a missing file, an unknown case and a score off the scale", async () => {
    const run = () => calibrate({ file, cases, model: judging({}), print });
    await expect(run()).rejects.toThrow("--collect 20");
    await save([label("gone", 1)]);
    await expect(run()).rejects.toThrow("no case gone");
    await save([label("a-one", 2)]);
    await expect(run()).rejects.toThrow();
  });
});
