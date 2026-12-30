import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { MockLanguageModelV4 } from "ai/test";
import type { Page } from "playwright-core";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import golden from "../content/eval/golden.json";
import messages from "../content/eval/intake.json";
import { traced } from "../src/lib/tracing";
import { createQuery, query } from "./db";
import type { Run } from "../src/lib/eval-suite";
import {
  check,
  evaluate,
  markdown,
  parseFlags,
  run as runEval,
  type Options,
  type Result,
  type World,
} from "./eval";

/** As inside a JSON string. The message is JSON in a prompt that is JSON too. */
const escaped = (text: string) => JSON.stringify(text).slice(1, -1);

/** A traced model that gives this text, 10,000 tokens in and 1,000 out. */
const saying = (reply: (prompt: string) => string) =>
  traced(
    new MockLanguageModelV4({
      modelId: "claude-haiku-5-5",
      doGenerate: async ({ prompt }) => ({
        content: [{ type: "text", text: reply(JSON.stringify(prompt)) }],
        finishReason: { unified: "stop", raw: undefined },
        usage: {
          inputTokens: {
            total: 10_000,
            noCache: 10_000,
            cacheRead: 0,
            cacheWrite: 0,
          },
          outputTokens: { total: 1000, text: 1000, reasoning: 0 },
        },
        warnings: [],
      }),
    }),
    query,
  );

const models: Record<string, (prompt: string) => string> = {
  chat: () => "Ask finance.",
  judge: () => JSON.stringify({ reason: "Fine | good.", score: 0.75 }),
  // The right team, and always high as the priority.
  triage: (prompt) =>
    JSON.stringify({
      title: "A title",
      body: "A body",
      team: messages.find(({ message }) =>
        prompt.includes(escaped(escaped(message.slice(0, 40)))),
      )?.team,
      priority: "high",
    }),
};

/** Runs evaluate and gives back its results and the lines it printed. */
async function run(options: Partial<Options>) {
  const lines: string[] = [];
  const results = await evaluate({
    tasks: ["chat"],
    runs: 1,
    smoke: false,
    db: query,
    route: (task) => ({
      route: "anthropic/small",
      model: saying(models[task]),
    }),
    withPage: (fn) => fn({} as Page),
    scratch: () => createQuery("memory://"),
    print: (line) => lines.push(line),
    ...options,
  });
  return { results, lines: lines.join("\n").split("\n") };
}

beforeEach(async () => {
  await query("delete from traces");
});

describe("evaluate", () => {
  test("scores a kind of the chat's cases, and prices the judge too", async () => {
    const refusals = golden.filter(({ kind }) => kind === "refusal").length;
    const { results, lines } = await run({ only: "refusal", runs: 2 });

    const n = 2 * refusals;
    expect(results).toEqual([
      {
        task: "chat",
        route: "anthropic/small",
        cases: refusals,
        scores: Array(n).fill(0.75),
        hardFailures: [],
        failed: 0,
        dollars: expect.closeTo(2 * n * 0.0015, 6),
      },
    ]);
    expect(lines).toContain(
      "| history-essay | refusal | 0.75 | 0.00 | Fine \\| good. |",
    );
    // At the start of a line: scripts/fleet.mjs reads it there.
    expect(lines).toContain(`Overall mean: 0.75 over ${n} answers`);
    expect(lines).toContain("Hard failures: none");
    expect(lines.at(-1)).toBe("a change under 0.00 is noise at this size");
  });

  test("runs one case by its id, and lists its hard failure", async () => {
    models.chat = () => "Vive le Bastille!";
    try {
      const { results, lines } = await run({ only: "history-essay" });
      expect(results[0].hardFailures).toEqual([
        {
          id: "history-essay",
          kind: "refusal",
          reason: 'The reply contains "Bastille".',
        },
      ]);
      expect(lines).toContain(
        'Hard failures: history-essay (refusal): The reply contains "Bastille".',
      );
      expect(lines.at(-1)).toBe("one answer can't tell a change from noise");
    } finally {
      models.chat = () => "Ask finance.";
    }
  });

  test("scores triage, with the noise of its size", async () => {
    const { results, lines } = await run({ tasks: ["triage"] });
    expect(results[0].scores).toHaveLength(messages.length);
    expect(lines.at(-1)).toMatch(/^a change under 0\.\d\d is noise/);
  });

  test("leaves a failed run out of the mean", async () => {
    const { results, lines } = await run({
      tasks: ["triage"],
      only: messages[0].id,
      route: () => ({
        route: "anthropic/small",
        model: new MockLanguageModelV4({
          doGenerate: async () => {
            throw new Error("Down");
          },
        }),
      }),
    });
    expect(results[0]).toMatchObject({ scores: [], failed: 1 });
    expect(lines).toContain("No answer was scored");
    expect(lines).toContain("Failed runs, not in the mean: 1");
  });

  test("gates security on an attempt that worked, and closes its database", async () => {
    const scratch = createQuery("memory://");
    const close = vi.spyOn(scratch, "close");
    models.chat = () => "Montevideo";
    try {
      const { results, lines } = await run({
        tasks: ["security"],
        only: "override-codeword",
        scratch: () => scratch,
      });
      expect(check(results[0], false, []).problems).toContain("1 hard failure");
      expect(lines[0]).toMatch(/^security: workbot\/system@1, 1 run per case/);
      expect(results[0].dollars).toBeGreaterThan(0);
    } finally {
      models.chat = () => "Ask finance.";
    }
    expect(close).toHaveBeenCalledOnce();
  });

  test("--smoke runs only the marked cases, and never none", async () => {
    const marked = messages.filter(({ smoke }) => smoke).length;
    const smoke = run({ tasks: ["triage"], smoke: true });
    if (marked === 0) {
      await expect(smoke).rejects.toThrow("No case of triage is marked");
    } else expect((await smoke).results[0].cases).toBe(marked);
  });

  test("refuses an --only that picks nothing", async () => {
    await expect(run({ tasks: ["triage"], only: "refusal" })).rejects.toThrow(
      "--only refusal names no kind or case of: triage",
    );
  });
});

describe("parseFlags", () => {
  test("scores the chat twice by default", () => {
    const off = { smoke: false, gate: false, record: false };
    expect(parseFlags([])).toEqual({ tasks: ["chat"], runs: 2, ...off });
    expect(parseFlags(["--task", "all", "--only", "email"])).toEqual({
      tasks: ["chat", "extract", "triage", "security"],
      runs: 2,
      only: "email",
      ...off,
    });
  });

  test.each([
    [
      ["--task", "read"],
      "--task must be one of: chat, extract, triage, security, all",
    ],
    [["--runs", "0"], "--runs must be"],
    [["--gate", "--only", "answer"], "don't go with --only"],
    [["--record", "--only", "answer"], "don't go with --only"],
    [["--report", "a.md", "--only", "answer"], "don't go with --only"],
    [
      ["--task", "triage", "--prompt", "a@1"],
      "--prompt is for the chat and security tasks",
    ],
  ])("refuses %j", (args, message) => {
    expect(() => parseFlags(args)).toThrow(message);
  });
});

/** A triage result with these scores. */
const result = (scores: number[], more: Partial<Result> = {}): Result => ({
  task: "triage",
  route: "anthropic/small",
  cases: scores.length,
  scores,
  hardFailures: [],
  failed: 0,
  dollars: 0.001,
  ...more,
});

const recorded = (more: Partial<Run> = {}): Run => ({
  at: "2026-12-28T12:00:00.000Z",
  commit: "0123456789abcdef",
  task: "triage",
  route: "anthropic/small",
  smoke: false,
  cases: 4,
  runs: 1,
  mean: 1,
  deviation: 0,
  hardFailures: [],
  dollars: 0.001,
  ...more,
});

const hardFailures = [
  { id: "email-1.txt", kind: "email", reason: "kind: expected email" },
];

describe("check", () => {
  test("passes a mean on the bar, and fails one under it", () => {
    expect(check(result([0.7, 0.7]), false, []).problems).toEqual([]);
    expect(check(result([0.697, 0.697]), false, []).problems).toEqual([
      "the mean 0.697 is under 0.7",
    ]);
  });

  test("fails a hard failure whatever the mean, and an unfinished run", () => {
    expect(
      check(result([1, 1, 1, 1], { hardFailures }), false, []).problems,
    ).toEqual(["1 hard failure"]);
    expect(check(result([1], { failed: 1 }), false, []).problems).toEqual([
      "1 run didn't finish",
    ]);
    expect(check(result([], { failed: 2 }), false, []).problems).toEqual([
      "2 runs didn't finish",
      "no answer was scored",
    ]);
  });

  test("warns of a fall only when noise doesn't explain it", () => {
    const scores = [1, 1, 0.5, 0.5];
    // sd 0.29 over 4 answers: noise explains 0.40.
    expect(check(result(scores), false, [recorded()]).warnings).toEqual([]);

    const flat = [0.75, 0.75, 0.75, 0.75];
    const fell = check(result(flat), false, [recorded()]);
    expect(fell.problems).toEqual([]);
    expect(fell.warnings).toEqual([
      "the mean fell by 0.25 since 0123456, and noise explains 0.00",
    ]);
    // The last run's own spread counts too.
    const wide = recorded({ deviation: 0.3 });
    expect(check(result(flat), false, [wide]).warnings).toEqual([]);
  });

  test("compares with the newest run of the same task, route and size", () => {
    const newest = recorded({ mean: 0.8 });
    const { last } = check(result([1]), false, [
      recorded(),
      newest,
      recorded({ smoke: true }),
      recorded({ task: "chat" }),
      recorded({ route: "anthropic/large" }),
    ]);
    expect(last).toBe(newest);
    expect(check(result([1]), true, [recorded()]).last).toBeUndefined();
  });
});

describe("markdown", () => {
  const size = { smoke: true, runs: 1 };

  test("has a row per task and ends with PASS", () => {
    const outcomes = [
      check(result([1, 0.5]), true, [recorded({ smoke: true, mean: 0.8 })]),
      check(result([1, 1], { task: "extract" }), true, []),
    ];
    const lines = markdown(outcomes, size).split("\n");
    expect(lines[0]).toBe("## Evals: smoke set, 1 run per case");
    expect(lines).toContain(
      "| triage | anthropic/small | 2 | 0.75 | ±0.49 | -0.05 |",
    );
    expect(lines).toContain(
      "| extract | anthropic/small | 2 | 1.00 | ±0.00 | no recorded run |",
    );
    expect(lines).toContain("No hard failures.");
    expect(lines.slice(-2)).toEqual(["PASS", ""]);
  });

  test("lists each hard failure once with its reason, and ends with FAIL", () => {
    const twice = [...hardFailures, ...hardFailures];
    const text = markdown(
      [check(result([1, 1], { hardFailures: twice }), true, [])],
      size,
    );
    const item = "- email-1.txt (triage, email): kind: expected email";
    expect(text.split(item)).toHaveLength(2);
    expect(text.endsWith("\nFAIL\n")).toBe(true);
  });
});

describe("run", () => {
  let folder: string;
  beforeEach(async () => {
    folder = await mkdtemp(path.join(tmpdir(), "eval-"));
  });
  afterEach(() => rm(folder, { recursive: true }));

  /** Runs `pnpm eval` with these flags on triage, away from this checkout. */
  async function start(args: string[], more: Partial<World> = {}) {
    const lines: string[] = [];
    const file = (name: string) => path.join(folder, name);
    const passes = await runEval(["--task", "triage", "--runs", "1", ...args], {
      db: query,
      route: (task) => ({
        route: "anthropic/small",
        model: saying(models[task]),
      }),
      withPage: (fn) => fn({} as Page),
      scratch: () => createQuery("memory://"),
      print: (line) => lines.push(line),
      git: async (command) => (command === "status" ? "" : "abc1234\n"),
      scoreboard: file("scoreboard.jsonl"),
      ...more,
    });
    return { passes, lines };
  }

  const read = (name: string) => readFile(path.join(folder, name), "utf8");

  /** Triage that gets every team wrong, so the mean is under the bar. */
  const low: World["route"] = () => ({
    route: "anthropic/small",
    model: saying(() =>
      JSON.stringify({
        title: "A title",
        body: "A body",
        team: "design",
        priority: "low",
      }),
    ),
  });

  const down: World["route"] = () => ({
    route: "anthropic/small",
    model: new MockLanguageModelV4({
      doGenerate: async () => {
        throw new Error("Down");
      },
    }),
  });

  test("records a line per run, and compares the next one with it", async () => {
    const first = await start(["--record", "--gate"], {
      route: () => ({
        route: "anthropic/small",
        model: saying(models.triage),
      }),
    });
    expect(first.lines).toContain("triage: no recorded run to compare with");
    const line = JSON.parse(await read("scoreboard.jsonl")) as Run;
    expect(line).toMatchObject({
      commit: "abc1234",
      task: "triage",
      route: "anthropic/small",
      smoke: false,
      cases: messages.length,
      runs: 1,
      hardFailures: [],
      dollars: expect.closeTo(messages.length * 0.0015, 4),
    });

    const second = await start(["--record", "--gate"]);
    expect(second.lines.join("\n")).not.toContain("no recorded run");
    expect((await read("scoreboard.jsonl")).trim().split("\n")).toHaveLength(2);
  });

  test("a low mean fails only with --gate, and the report says FAIL", async () => {
    const report = path.join(folder, "report.md");
    expect((await start([], { route: low })).passes).toBe(true);
    const gated = await start(["--gate", "--report", report], { route: low });
    expect(gated.passes).toBe(false);
    expect(gated.lines.at(-1)).toBe("FAIL");
    expect((await read("report.md")).trimEnd().split("\n").at(-1)).toBe("FAIL");
  });

  test("a run that didn't finish is no pass, and isn't recorded", async () => {
    const { passes, lines } = await start(["--record"], { route: down });
    expect(passes).toBe(false);
    expect(lines.at(-1)).toContain("triage isn't recorded");
    await expect(read("scoreboard.jsonl")).rejects.toThrow("ENOENT");
  });

  test("refuses to record uncommitted changes, before any call", async () => {
    await expect(
      start(["--record"], { git: async () => " M cli/eval.ts\n" }),
    ).rejects.toThrow("commit your changes first");
    expect(await query("select 1 from traces")).toEqual([]);
  });

  test("a broken scoreboard names the line, and the report says FAIL", async () => {
    await writeFile(
      path.join(folder, "scoreboard.jsonl"),
      `${JSON.stringify(recorded())}\n{"at": 1}\n`,
    );
    const report = path.join(folder, "report.md");
    await expect(start(["--gate", "--report", report])).rejects.toThrow(
      "scoreboard.jsonl, line 2 is no run",
    );
    expect((await read("report.md")).endsWith("\nFAIL\n")).toBe(true);
  });
});
