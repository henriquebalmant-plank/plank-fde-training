// Runs the fleet against a GitHub, a git and a claude that live in memory.
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, test } from "vitest";

import {
  BASE,
  brief,
  CI_CHECK,
  ciOf,
  createFleet,
  failingLines,
  machine,
  parseTasks,
  percentile,
  protectedBy,
  squashMessage,
  verdictOf,
} from "./fleet.mjs";
import { FleetSchema } from "../src/lib/scoreboard";

const MINUTE = 60_000;

type Options = {
  cwd?: string;
  log?: string;
  agent?: boolean;
  env?: Record<string, string>;
};
type Result = { code: number; stdout: string; stderr: string };

type Issue = {
  number: number;
  title: string;
  body: string;
  state: "OPEN" | "CLOSED";
  createdAt: string;
};

type Pull = {
  number: number;
  headRefName: string;
  headRefOid: string;
  isCrossRepository: boolean;
  body: string;
  state: "OPEN" | "MERGED" | "CLOSED";
  mergeable: string;
  mergedAt: string | null;
  mergeCommit: { oid: string } | null;
  statusCheckRollup: { name: string; status: string; conclusion: string }[];
  message: string;
  files: string[];
  comments: string[];
};

const ok = (stdout = ""): Result => ({ code: 0, stdout, stderr: "" });
const failed = (stderr: string): Result => ({ code: 1, stdout: "", stderr });

const ci = (conclusion: string) => [
  { name: CI_CHECK, status: "COMPLETED", conclusion },
];

/** The value after a flag. */
const flag = (args: string[], name: string) => args[args.indexOf(name) + 1];

function createWorld(root: string) {
  const world = {
    root,
    worktrees: path.join(root, "worktrees"),
    issues: [] as Issue[],
    pulls: [] as Pull[],
    /** The branches on GitHub, other than the base. */
    branches: new Map<string, { sha: string; message: string }>(),
    /** The base branch's commits, newest last. */
    base: ["base0"],
    checkedOut: BASE,
    dirty: "",
    calls: [] as { command: string; args: string[]; options: Options }[],
    agents: new Map<number, { began: string; args: string[]; cwd: string }>(),
    printed: [] as string[],
    clock: Date.parse("2026-12-24T10:00:00Z"),
    /** When a session's log was last written, for the ones that ended. */
    endedAt: 0,
    /** Answers for `pnpm check` and the eval, by the base's commits. */
    check: (() => ok()) as (base: string[]) => Result,
    eval: (() => ok()) as () => Result,
    review: (() => ok("Fine.\n\nVerdict: approve\n")) as (
      pull: number,
    ) => Result,
    install: () => ok(),
    cloud: () => ok("View: https://claude.ai/code/session_01ABCDEFGH?m=0"),
    began: async (pid: number) => world.agents.get(pid)?.began ?? "",
    stop: (pid: number) => void world.agents.delete(pid),
    wroteAt: () => world.endedAt,
    now: () => world.clock,
    sleep: async (ms: number) => void (world.clock += ms),
    uuid: () => `uuid-${world.agents.size + 1}`,
    print: (text: string) => void world.printed.push(text),
    start: async (
      command: string,
      args: string[],
      options: { cwd: string; log: string },
    ) => {
      world.calls.push({ command, args, options });
      const pid = 100 + world.calls.length;
      world.agents.set(pid, { began: `began ${pid}`, args, cwd: options.cwd });
      return pid;
    },
    run: async (command: string, args: string[], options: Options = {}) => {
      world.calls.push({ command, args, options });
      if (command === "git") return git(args);
      if (command === "gh") return gh(args);
      if (command === "pnpm" && args[0] === "install") return world.install();
      if (command === "pnpm" && args[0] === "check") {
        return world.check(world.base);
      }
      if (command === "pnpm" && args[0] === "eval") return world.eval();
      if (command === "claude") {
        return world.review(Number(args[1].split(" ")[1]));
      }
      if (command === "script") return world.cloud();
      throw new Error(`No fake for ${command} ${args.join(" ")}`);
    },
  };

  function git(args: string[]): Result {
    const [name] = args;
    if (name === "rev-parse") {
      if (args.includes("--abbrev-ref")) return ok(world.checkedOut);
      if (args.includes("--verify")) {
        const branch = args.at(-1)!.replace("refs/remotes/origin/", "");
        return world.branches.has(branch) ? ok("sha") : failed("");
      }
      return ok(world.base.at(-1));
    }
    if (name === "status") return ok(world.dirty);
    if (name === "ls-remote") {
      return ok(
        [...world.branches]
          .map(([branch, { sha }]) => `${sha}\trefs/heads/${branch}`)
          .join("\n"),
      );
    }
    if (name === "log") {
      const sha = args.at(-1)!.split("..").at(-1);
      const found = [...world.branches.values()].find((b) => b.sha === sha);
      return ok(found?.message ?? "");
    }
    if (name === "rev-list") return ok("1");
    if (name === "push") {
      const [source, target] = args[2].split(":refs/heads/");
      if (target !== BASE) {
        const from = [...world.branches.values()].find((b) => b.sha === source);
        world.branches.set(target, from!);
      }
      return ok();
    }
    if (name === "revert") {
      world.base.push(`revert-${args.at(-1)}`);
      return ok();
    }
    if (name === "worktree") {
      mkdirSync(
        args.find((arg) => arg.startsWith(world.worktrees))!,
        {
          recursive: true,
        },
      );
      return ok();
    }
    if (["fetch", "merge"].includes(name)) return ok();
    throw new Error(`No fake for git ${args.join(" ")}`);
  }

  function gh(args: string[]): Result {
    const [group, action, id] = args;
    const issue = () => world.issues.find((i) => i.number === Number(id))!;
    const pull = () => world.pulls.find((p) => p.number === Number(id))!;
    switch (`${group} ${action}`) {
      case "issue list":
        return ok(JSON.stringify(world.issues));
      case "label create":
        return ok();
      case "issue create": {
        const number = world.issues.length + 1;
        addIssue(world, number, flag(args, "--title"), flag(args, "--body"));
        return ok(`https://github.com/o/r/issues/${number}`);
      }
      case "issue close":
        issue().state = "CLOSED";
        return ok();
      case "issue reopen":
        issue().state = "OPEN";
        return ok();
      case "pr list":
        return ok(
          JSON.stringify(
            world.pulls.filter(
              ({ state }) => args.includes("all") || state === "OPEN",
            ),
          ),
        );
      case "pr create": {
        const branch = flag(args, "--head");
        addPull(world, branch, {
          headRefOid: world.branches.get(branch)!.sha,
          body: flag(args, "--body"),
          statusCheckRollup: [],
        });
        return ok();
      }
      case "pr edit":
        pull().body = flag(args, "--body");
        return ok();
      case "pr comment":
        pull().comments.push(flag(args, "--body"));
        return ok();
      case "pr merge": {
        const merged = pull();
        const sha = `squash${merged.number}`;
        world.base.push(sha);
        merged.state = "MERGED";
        merged.mergeCommit = { oid: sha };
        merged.mergedAt = new Date(world.clock).toISOString();
        return ok();
      }
      case "pr view":
        return ok(pull().mergeCommit?.oid);
      case "run view":
        return ok("noise\nFAIL src/lib/a.test.ts\nmore noise");
    }
    if (group === "api") {
      const [, number, what] = /pulls\/(\d+)\/(\w+)/.exec(args.join(" "))!;
      const found = world.pulls.find((p) => p.number === Number(number))!;
      return ok(what === "files" ? found.files.join("\n") : found.message);
    }
    throw new Error(`No fake for gh ${args.join(" ")}`);
  }

  return world;
}

type World = ReturnType<typeof createWorld>;

function addIssue(
  world: World,
  number: number,
  title?: string,
  body = "Do it",
) {
  world.issues.push({
    number,
    title: title ?? `F-0${number}: Task ${number}`,
    body,
    state: "OPEN",
    createdAt: new Date(world.clock).toISOString(),
  });
}

function addPull(world: World, branch: string, own: Partial<Pull> = {}) {
  const number = 50 + world.pulls.length;
  const issue = branch.split("/")[1];
  const pull: Pull = {
    number,
    headRefName: branch,
    headRefOid: `head${number}`,
    isCrossRepository: false,
    body: `Closes #${issue}`,
    state: "OPEN",
    mergeable: "MERGEABLE",
    mergedAt: null,
    mergeCommit: null,
    statusCheckRollup: ci("SUCCESS"),
    message: `Fix ${issue}\n\nBecause.\n\nCloses #${issue}`,
    files: ["src/lib/utils.ts"],
    comments: [],
    ...own,
  };
  world.pulls.push(pull);
  return pull;
}

let root: string;
let world: World;

beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), "fleet-"));
  writeFileSync(path.join(root, ".env.local"), "");
  world = createWorld(root);
});

afterEach(() => rmSync(root, { recursive: true, force: true }));

// A new fleet each time, as each command is a new process.
const fleet = () => createFleet(world as never);
const saved = () =>
  JSON.parse(readFileSync(path.join(root, ".fleet.json"), "utf8"));
const calls = (command: string, ...start: string[]) =>
  world.calls.filter(
    (call) =>
      call.command === command &&
      start.every((arg, index) => call.args[index] === arg),
  );
const dispatch = (local = 6, cloud = 0) => fleet().dispatch({ local, cloud });
const merge = (batch = 6) => fleet().merge({ batch });

/** Ends every local agent, `minutes` after now. */
function endAgents(minutes = 30) {
  world.clock += minutes * MINUTE;
  world.endedAt = world.clock;
  world.agents.clear();
}

const task = (
  id: string,
  changes: string[],
  extra = "",
) => `## ${id}: Title of ${id}

### Goal

A goal.

### Acceptance criteria

- One.

### Constraints

- None.

### Related code and docs

${changes.map((file) => `- Changes: \`${file}\``).join("\n")}
- Reads: \`src/lib/config.ts\`
${extra}
### Test

\`x.test.ts\` fails first.
`;

describe("parseTasks", () => {
  test("reads each task's id, title, text and changed files", () => {
    const { tasks, problems } = parseTasks(
      `# Tasks\n\n${task("F-01", ["src/lib/utils.ts", "src/lib/utils.test.ts"])}\n${task("F-02", ["src/lib/web.ts"])}`,
    );
    expect(problems).toEqual([]);
    expect(tasks.map(({ id }) => id)).toEqual(["F-01", "F-02"]);
    expect(tasks[0].title).toBe("Title of F-01");
    expect(tasks[0].changes).toEqual([
      "src/lib/utils.ts",
      "src/lib/utils.test.ts",
    ]);
    expect(tasks[0].body).toMatch(/^### Goal[^]*fails first\.$/);
  });

  test("ignores headings inside a code block", () => {
    const text = task("F-01", ["src/lib/web.ts"]).replace(
      "A goal.",
      "```\n## Not a task\n```",
    );
    expect(parseTasks(text).problems).toEqual([]);
  });

  test.each([
    ["", "The list has no tasks"],
    ["## A title\n", '"## A title" is not "## F-NN: <title>"'],
    [
      task("F-01", ["src/lib/web.ts"]) + task("F-02", ["src/lib/web.ts"]),
      "F-01 and F-02 both change src/lib/web.ts",
    ],
    [
      task("F-01", ["src/lib/web.ts"]) + task("F-01", ["src/lib/utils.ts"]),
      "F-01 is in the list twice",
    ],
    [
      task("F-01", ["src/lib/chat.test.ts"]),
      "F-01 changes src/lib/chat.test.ts, which is protected (src/lib/chat)",
    ],
    [task("F-01", []), "F-01 names no file it changes"],
    [
      task("F-01", ["src/lib/web.ts"], "- Changes: `a.ts` and `b.ts`\n"),
      'F-01: "- Changes: `a.ts` and `b.ts`" is not "- Changes: `path`"',
    ],
    [task("F-01", ["src/lib/"]), "F-01: src/lib/ must name one file"],
    [
      task("F-01", ["./src/lib/web.ts"]),
      "F-01: ./src/lib/web.ts must be a plain path from the repository's root",
    ],
    [
      task("F-01", ["src/lib/web.ts"]).replace("A goal.", ""),
      'F-01 has an empty "### Goal"',
    ],
    [
      task("F-01", ["src/lib/web.ts"]).replace("### Test", "### Tests"),
      'F-01 needs one "### Test", and has 0',
    ],
  ])("refuses a bad list %#", (text, problem) => {
    expect(parseTasks(text).problems).toContain(problem);
  });
});

test.each([
  "cli/chat.ts",
  "scripts/fleet.mjs",
  ".claude/settings.json",
  "src/lib/agent.ts",
  "src/lib/agent.test.ts",
  "src/lib/agent.live.test.ts",
  "src/lib/browse.live.test.ts",
  "src/lib/tools/notes.ts",
  "src/app/api/chat/route.test.ts",
  "src/app/requests/[id]/actions.test.ts",
  "src/app/admin/admin-nav.test.tsx",
  "agents.md",
  "vitest.config.mts",
  "vitest.live.config.ts",
])("%s is protected", (file) => {
  expect(protectedBy(file)).not.toBeNull();
});

test.each([
  "src/lib/web.ts",
  "src/lib/voice-model.ts",
  "src/lib/document-model.ts",
  "src/lib/browser-proxy.ts",
  "src/app/api/health/route.ts",
  "src/app/requests/[id]/status-buttons.tsx",
  "site/AGENTS.md",
  "docs/fleet.md",
])("%s is open to tasks", (file) => {
  expect(protectedBy(file)).toBeNull();
});

test("only an exact last line is a verdict", () => {
  expect(verdictOf("Good\n\nVerdict: approve\n")).toBe("approve");
  expect(verdictOf("Verdict: request changes")).toBe("request changes");
  expect(verdictOf("Verdict: approve\nMore")).toBeNull();
  expect(verdictOf("**Verdict: approve**")).toBeNull();
  expect(verdictOf("")).toBeNull();
});

test("the squash message closes the issue once, without attribution", () => {
  expect(
    squashMessage(
      "Trim names\n\nThey had spaces.\n\nCloses #7\n\nCo-Authored-By: Claude <a@b.c>\n🤖 Generated with [Claude Code](x)",
      7,
    ),
  ).toEqual({ subject: "Trim names", body: "They had spaces.\n\nCloses #7" });
  expect(squashMessage("Trim names", 7).body).toBe("Closes #7");
});

test("failingLines keeps the lines that say what failed", () => {
  expect(failingLines("fine\n\u001b[31mFAIL a.test.ts\u001b[0m\nfine")).toBe(
    "FAIL a.test.ts",
  );
  expect(failingLines("one\ntwo")).toBe("one\ntwo");
});

test("ciOf reads the latest run of the CI job only", () => {
  const job = { name: CI_CHECK, status: "COMPLETED" };
  expect(ciOf([])).toBe("pending");
  expect(ciOf([{ name: "Vercel", status: "COMPLETED" }])).toBe("pending");
  expect(ciOf([{ name: CI_CHECK, status: "IN_PROGRESS" }])).toBe("pending");
  expect(ciOf([{ ...job, conclusion: "CANCELLED" }])).toBe("cancelled");
  expect(
    ciOf([
      { ...job, conclusion: "SUCCESS", startedAt: "2026-12-24T11:00:00Z" },
      { ...job, conclusion: "FAILURE", startedAt: "2026-12-24T10:00:00Z" },
    ]),
  ).toBe("passed");
});

test("percentile uses the nearest rank", () => {
  expect(percentile([10, 1, 9, 2, 8, 3, 7, 4, 6, 5], 0.9)).toBe(9);
  expect(percentile([4], 0.9)).toBe(4);
});

describe("brief", () => {
  const shared = { issue: 7, title: "F-07: Trim", body: "### Goal\n\nTrim." };

  test.each(["local", "cloud"] as const)(
    "tells a %s agent the rules",
    (lane) => {
      const text = brief({ ...shared, lane, session: "abc" });
      for (const rule of [
        "### Goal",
        "Write the test first",
        "see it fail",
        "`pnpm check`",
        "one commit",
        "`Closes #7`",
        "Add no `Co-Authored-By` line",
        "already approved",
        "Don't merge it",
        "fleet/7",
      ]) {
        expect(text).toContain(rule);
      }
    },
  );

  test("only a local agent opens its own pull request", () => {
    const local = brief({ ...shared, lane: "local", session: "abc" });
    expect(local).toContain(`gh pr create --base ${BASE} --head fleet/7`);
    expect(local).toContain("- Claude Code: session abc");
    const cloud = brief({ ...shared, lane: "cloud" });
    expect(cloud).not.toContain("gh pr create");
    expect(cloud).toContain("pnpm install --frozen-lockfile");
  });

  test("a second session gets the findings", () => {
    const text = brief({
      ...shared,
      lane: "local",
      session: "abc",
      fix: { reason: "CI failed", text: "FAIL a.test.ts" },
    });
    expect(text).toContain("FAIL a.test.ts");
    expect(text).not.toContain("gh pr create");
  });
});

describe("file", () => {
  const list =
    task("F-01", ["src/lib/web.ts"]) + task("F-02", ["src/lib/a.ts"]);

  test("files each task once, however often it runs", async () => {
    await fleet().file(list);
    await fleet().file(list);
    expect(world.issues.map(({ title }) => title)).toEqual([
      "F-01: Title of F-01",
      "F-02: Title of F-02",
    ]);
    expect(flag(calls("gh", "issue", "create")[0].args, "--label")).toBe(
      "fleet",
    );
  });

  test("a dry run files nothing and creates no label", async () => {
    await fleet().file(list, { dryRun: true });
    expect(world.issues).toEqual([]);
    expect(calls("gh", "label")).toEqual([]);
    expect(world.printed.join("\n")).toContain("2 would be filed");
  });

  test.each([true, false])("refuses a bad list, dry run %s", async (dryRun) => {
    const bad = task("F-01", ["package.json"]);
    await expect(fleet().file(bad, { dryRun })).rejects.toThrow("protected");
    expect(world.calls).toEqual([]);
  });
});

describe("a list that opens protected files", () => {
  const WORKFLOW = ".github/workflows/eval.yml";
  const opening = (...files: string[]) =>
    `# Tasks\n\n${files.map((file) => `- May change: \`${file}\``).join("\n")}\n\n`;

  test("lets its tasks change those files and no others", () => {
    const changes = task("F-51", [WORKFLOW]);
    expect(parseTasks(opening(WORKFLOW) + changes).problems).toEqual([]);
    expect(
      parseTasks(opening("src/lib/system-prompt.ts") + changes).problems,
    ).toEqual([`F-51 changes ${WORKFLOW}, which is protected (.github/)`]);
  });

  test("is read above the first task only, never from a task", () => {
    const text = task("F-51", [WORKFLOW], `- May change: \`${WORKFLOW}\`\n`);
    expect(parseTasks(text).problems).toHaveLength(1);
  });

  test.each([
    ["- May change: .github/a.yml", 'is not "- May change: `path`"'],
    ["- May change: `.github/`", "must name one file"],
    ["- May change: `.github/*`", "must name one file"],
    ["- May change: `src/lib/web.ts`", "isn't protected"],
  ])("refuses %s", (line, problem) => {
    const { problems } = parseTasks(
      `${line}\n\n${task("F-51", ["src/lib/web.ts"])}`,
    );
    expect(problems).toEqual([expect.stringContaining(problem)]);
  });

  test("still leaves the merge to a person", async () => {
    await fleet().file(opening(WORKFLOW) + task("F-51", [WORKFLOW]));
    const pull = addPull(world, "fleet/1", { files: [WORKFLOW] });
    await merge();
    expect(pull.state).toBe("OPEN");
    expect(saved().tasks[1].person.reason).toContain(WORKFLOW);
  });
});

test("a fleet with its own base and label uses them everywhere", async () => {
  const base = "release/day-25";
  const own = () =>
    createFleet(world as never, { base, label: "fleet-day-25" });
  world.checkedOut = base;
  await own().file(task("F-51", ["src/lib/web.ts"]));
  await own().dispatch({ local: 1, cloud: 0 });
  endAgents();
  addPull(world, "fleet/1");
  addIssue(world, 2);
  addPull(world, "fleet/2");
  world.check = (commits) =>
    commits.at(-1) === "squash51" ? failed("FAIL a.test.ts") : ok();
  await own().merge({ batch: 6 });

  expect(saved().reverts).toHaveLength(1);
  const said = world.calls.map(({ args }) => args.join(" "));
  expect(said.join("\n")).not.toContain(BASE);
  expect(said).toContain(`push origin HEAD:refs/heads/${base}`);
  expect(calls("claude")[0].args[1]).toContain(`gh pr create --base ${base}`);
  const labels = calls("gh")
    .filter(({ args }) => args.includes("--label"))
    .map(({ args }) => flag(args, "--label"));
  expect(new Set(labels)).toEqual(new Set(["fleet-day-25"]));
  expect(calls("gh", "label", "create")[0].args[2]).toBe("fleet-day-25");
});

describe("dispatch", () => {
  beforeEach(() => [1, 2, 3, 4].forEach((number) => addIssue(world, number)));

  test("fills the local slots, then the cloud ones, up to their number", async () => {
    await dispatch(2, 1);
    const lanes = Object.values(saved().tasks).map(
      (entry) => (entry as { lane?: string }).lane,
    );
    expect(lanes).toEqual(["local", "local", "cloud", undefined]);
    await dispatch(2, 1);
    expect(calls("claude")).toHaveLength(2);
    expect(calls("script")).toHaveLength(1);
  });

  test("starts a local agent in its own worktree, with a tool list and no MCP", async () => {
    await dispatch(1);
    const [{ args, options }] = calls("claude");
    expect(options.cwd).toBe(path.join(world.worktrees, "1"));
    expect(args[0]).toBe("-p");
    expect(args[1]).toContain("issue #1");
    expect(flag(args, "--model")).toBe("sonnet");
    expect(flag(args, "--session-id")).toBe("uuid-1");
    expect(flag(args, "--permission-mode")).toBe("acceptEdits");
    expect(flag(args, "--allowedTools")).toContain("Bash(gh pr create *)");
    expect(flag(args, "--disallowedTools")).toContain("comments");
    expect(args).toContain("--strict-mcp-config");
    expect(calls("git", "worktree", "add")[0].args).toEqual(
      expect.arrayContaining(["-B", "fleet/1", `origin/${BASE}`]),
    );
    expect(existsSync(path.join(world.worktrees, "1", ".env.local"))).toBe(
      false,
    );
  });

  test("starts a cloud agent under a terminal and keeps its session", async () => {
    await dispatch(0, 1);
    const [{ args }] = calls("script");
    expect(args.slice(0, 4)).toEqual(["-q", "/dev/null", "claude", "--cloud"]);
    expect(saved().tasks[1].cloud).toBe("session_01ABCDEFGH");
  });

  test("logs a start that fails and tries it again next round", async () => {
    world.install = () => failed("no network");
    world.cloud = () => failed("limit reached");
    await dispatch(1, 1);
    expect(saved().tasks[1].run).toBeUndefined();
    expect(world.printed.join("\n")).toMatch(/#1 didn't start[^]*no network/);
    world.install = () => ok();
    world.cloud = () => ok("session_01ABCDEFGH");
    await dispatch(1, 1);
    expect(saved().tasks[1].run.lane).toBe("local");
    expect(saved().tasks[2].run.lane).toBe("cloud");
  });

  test("a session that ends at once doesn't count as a try", async () => {
    for (let round = 0; round < 4; round++) {
      await dispatch(1);
      endAgents(1);
    }
    await dispatch(1);
    expect(saved().tasks[1].person).toBeUndefined();
    expect(saved().tasks[1].run).toBeDefined();
  });

  test("leaves a task to a person after 2 sessions without a pull request", async () => {
    await dispatch(1);
    endAgents();
    await dispatch(1);
    endAgents();
    await dispatch(1);
    expect(saved().tasks[1].person.reason).toContain("2 sessions");
    expect(saved().tasks[2].run.lane).toBe("local");
  });

  test("stops an agent that runs for 2 hours", async () => {
    await dispatch(1);
    world.clock += 121 * MINUTE;
    await dispatch(0);
    expect(world.agents.size).toBe(0);
    expect(saved().tasks[1].person.reason).toContain("121 minutes");
  });

  test("opens the pull request of a cloud agent's branch", async () => {
    await dispatch(0, 1);
    world.branches.set("fleet/1", {
      sha: "abc1234",
      message: "Trim\n\nSpaces.\n\nCloses #1",
    });
    await dispatch(0, 0);
    const [{ args }] = calls("gh", "pr", "create");
    expect(flag(args, "--title")).toBe("Trim");
    expect(flag(args, "--base")).toBe(BASE);
    expect(world.pulls[0].body).toContain(
      "https://claude.ai/code/session_01ABCDEFGH",
    );
    expect(world.pulls[0].body).toContain("Closes #1");
    expect(saved().tasks[1].run).toBeUndefined();
  });

  test("finds a cloud agent's branch under another name", async () => {
    await dispatch(0, 1);
    world.branches.set("claude/other", { sha: "no", message: "Closes #12" });
    world.branches.set("claude/trim-x1", {
      sha: "yes",
      message: "T\n\nCloses #1",
    });
    await dispatch(0, 0);
    expect(world.pulls).toMatchObject([
      { headRefName: "fleet/1", headRefOid: "yes" },
    ]);
  });

  test("ignores a pull request from a fork", async () => {
    addPull(world, "fleet/1", { isCrossRepository: true });
    await dispatch(1);
    expect(saved().tasks[1].run.lane).toBe("local");
  });

  test("refuses another branch and a checkout with changes", async () => {
    world.checkedOut = "main";
    await expect(dispatch()).rejects.toThrow(`Run the fleet on ${BASE}`);
    world.checkedOut = BASE;
    world.dirty = " M a.ts";
    await expect(dispatch()).rejects.toThrow("uncommitted changes");
  });
});

describe("merge", () => {
  beforeEach(() => [1, 2, 3].forEach((number) => addIssue(world, number)));

  test("reviews, comments, squash-merges and closes the issue", async () => {
    const pull = addPull(world, "fleet/1");
    await merge();
    expect(pull.comments[0]).toMatch(/Verdict: approve$/);
    const [{ args }] = calls("gh", "pr", "merge");
    expect(args).toContain("--squash");
    expect(flag(args, "--match-head-commit")).toBe("head50");
    expect(flag(args, "--subject")).toBe("Fix 1");
    expect(flag(args, "--body")).toBe("Because.\n\nCloses #1");
    expect(world.issues[0].state).toBe("CLOSED");
    expect(saved()).toMatchObject({ green: "squash50", unchecked: [] });
  });

  test("checks once before the first batch and once after each", async () => {
    addPull(world, "fleet/1");
    addPull(world, "fleet/2");
    await merge();
    expect(calls("pnpm", "check")).toHaveLength(2);
    addPull(world, "fleet/3");
    await merge();
    expect(calls("pnpm", "check")).toHaveLength(3);
    const gates = calls("pnpm", "eval");
    expect(gates).toHaveLength(3);
    expect(gates[0].args.join(" ")).toBe("eval --task all --smoke --gate");
    expect(gates[0].options.env).toEqual({ DATABASE_URL: "memory://" });
  });

  test("takes no more than the batch, and only what passed CI", async () => {
    addPull(world, "fleet/1", { statusCheckRollup: [] });
    addPull(world, "fleet/2");
    addPull(world, "fleet/3");
    await merge(1);
    expect(world.pulls.map(({ state }) => state)).toEqual([
      "OPEN",
      "MERGED",
      "OPEN",
    ]);
  });

  test("reviews a head once, and sends requested changes to one more session", async () => {
    const pull = addPull(world, "fleet/1");
    world.review = () => ok("Broken.\nVerdict: request changes");
    await merge();
    await merge();
    expect(pull.comments).toHaveLength(1);
    expect(pull.state).toBe("OPEN");

    await dispatch(1);
    const [{ args }] = calls("claude").filter(
      ({ options }) => options.cwd !== root,
    );
    expect(args[1]).toContain("Broken.");

    pull.headRefOid = "head-b";
    endAgents();
    await merge();
    expect(pull.comments).toHaveLength(2);
    expect(saved().tasks[1].person.reason).toContain("after a second session");
    await dispatch(1);
    expect(saved().tasks[1].run).toBeUndefined();

    // A person pushes a fix, so the queue looks again.
    pull.headRefOid = "head-c";
    world.review = () => ok("Verdict: approve");
    await merge();
    expect(pull.state).toBe("MERGED");
  });

  test("a second session that pushes nothing goes to a person", async () => {
    addPull(world, "fleet/1", { statusCheckRollup: ci("FAILURE") });
    await merge();
    expect(saved().tasks[1].fix.reason).toBe("CI failed");
    await dispatch(1);
    endAgents();
    await dispatch(1);
    expect(saved().tasks[1].person.reason).toContain("pushed nothing");
  });

  test("a conflict gets a second session", async () => {
    addPull(world, "fleet/1", {
      mergeable: "CONFLICTING",
      statusCheckRollup: [],
    });
    await merge();
    expect(saved().tasks[1].fix.reason).toContain("conflicts");
  });

  test("a review without a verdict is run again, and never posted", async () => {
    const pull = addPull(world, "fleet/1");
    world.review = () => ok("bug-hunter did not complete.");
    await merge();
    expect(pull).toMatchObject({ state: "OPEN", comments: [] });
    world.review = () => ok("Verdict: approve");
    await merge();
    expect(pull.state).toBe("MERGED");
  });

  test("3 reviews without a verdict go to a person, but a limit doesn't", async () => {
    addPull(world, "fleet/1");
    world.review = () => failed("limit reached");
    for (let round = 0; round < 4; round++) await merge();
    expect(saved().tasks[1].person).toBeUndefined();
    world.review = () => ok("No verdict");
    for (let round = 0; round < 3; round++) await merge();
    expect(saved().tasks[1].person.reason).toContain("without a verdict");
  });

  test("leaves a protected path to a person, with its review", async () => {
    const pull = addPull(world, "fleet/1", { files: ["src/lib/chat.ts"] });
    await merge();
    expect(pull.state).toBe("OPEN");
    expect(pull.comments).toHaveLength(1);
    expect(saved().tasks[1].person.reason).toContain("src/lib/chat.ts");
  });

  test("reverts the last merge until the check passes, and reopens its issue", async () => {
    addPull(world, "fleet/1");
    addPull(world, "fleet/2");
    world.check = (base) =>
      base.includes("squash51") && !base.includes("revert-squash51")
        ? failed(`FAIL ${root}/src/lib/a.test.ts`)
        : ok();
    await merge();
    expect(world.issues.map(({ state }) => state)).toEqual([
      "CLOSED",
      "OPEN",
      "OPEN",
    ]);
    const [{ args }] = calls("gh", "issue", "reopen");
    expect(args[2]).toBe("2");
    expect(flag(args, "--comment")).toContain("FAIL ./src/lib/a.test.ts");
    expect(saved()).toMatchObject({
      green: "revert-squash51",
      unchecked: [],
      reverts: [{ issue: 2, sha: "squash51", reopened: true }],
    });
    expect(saved().tasks[2].fix.reverted).toBe(true);

    // The next session starts from the branch, and its push opens a new one.
    world.branches.set("fleet/2", { sha: "head51", message: "Fix 2" });
    await dispatch(1);
    expect(saved().tasks[2].run.fix).toBeDefined();
    world.branches.set("fleet/2", {
      sha: "again",
      message: "Fix 2\n\nCloses #2",
    });
    endAgents();
    await dispatch(0);
    expect(world.pulls.at(-1)).toMatchObject({ headRefOid: "again" });
    expect(world.pulls.at(-1)!.body).toContain("session uuid-1");
    expect(saved().tasks[2].person).toBeUndefined();
  });

  test("reverts nothing when a failed check passes the second time", async () => {
    const pull = addPull(world, "fleet/1");
    let failures = 1;
    world.check = (base) =>
      base.includes("squash50") && failures-- > 0
        ? failed("TestTimeoutError: Test timed out in 5000ms.")
        : ok();
    await merge();
    expect(pull.state).toBe("MERGED");
    // One before the batch, and two after it.
    expect(calls("pnpm", "check")).toHaveLength(3);
    expect(saved()).toMatchObject({ green: "squash50", unchecked: [] });
    expect(calls("git", "revert")).toEqual([]);
  });

  test("reverts when the gate fails twice, whatever it prints", async () => {
    addPull(world, "fleet/1");
    world.eval = () =>
      world.base.at(-1) === "squash50"
        ? { code: 1, stdout: "Overall mean: 0.95\nFAIL", stderr: "" }
        : ok();
    await merge();
    expect(saved().reverts).toHaveLength(1);
    expect(saved().reverts[0].failure).toContain("FAIL");
    // One before the batch, 2 tries after it, and one after the revert.
    expect(calls("pnpm", "eval")).toHaveLength(4);
  });

  test("keeps the batch when the gate passes on its second try", async () => {
    addPull(world, "fleet/1");
    let tries = 0;
    world.eval = () => (++tries === 2 ? failed("503") : ok());
    await merge();
    expect(calls("pnpm", "eval")).toHaveLength(3);
    expect(saved()).toMatchObject({ green: "squash50", reverts: [] });
  });

  test("merges nothing onto a branch that already fails", async () => {
    const pull = addPull(world, "fleet/1");
    world.check = () => failed("FAIL old.test.ts");
    await expect(merge()).rejects.toThrow("Fix it by hand");
    expect(pull.state).toBe("OPEN");
    expect(calls("git", "revert")).toEqual([]);
  });

  test("closes the issue of a pull request that a person merged", async () => {
    addPull(world, "fleet/1", {
      state: "MERGED",
      mergedAt: "2026-12-24T11:00:00Z",
      mergeCommit: { oid: "by-hand" },
    });
    await dispatch(0);
    expect(world.issues[0].state).toBe("CLOSED");
  });

  test("needs .env.local for the eval", async () => {
    rmSync(path.join(root, ".env.local"));
    await expect(merge()).rejects.toThrow(".env.local");
  });
});

test("status prints a row per task with its lane, state and time", async () => {
  [1, 2, 3, 4].forEach((number) => addIssue(world, number));
  addPull(world, "fleet/3", { statusCheckRollup: ci("FAILURE") });
  addPull(world, "fleet/4", {
    state: "MERGED",
    mergedAt: "2026-12-24T11:00:00Z",
    mergeCommit: { oid: "x" },
  });
  await dispatch(1);
  world.clock += 7 * MINUTE;
  world.printed = [];
  await fleet().status();
  const text = world.printed.join("\n");
  expect(text).toMatch(/#1 .*local +local +7m/);
  expect(text).toMatch(/#2 .*queued/);
  expect(text).toMatch(/#3 .*PR #50, CI failed/);
  expect(text).toMatch(/#4 .*merged/);
  expect(text).toContain("1 local, 1 queued, 1 pr, 1 merged");
});

test("run goes on until every task is merged, then prints the report", async () => {
  addIssue(world, 1);
  addIssue(world, 2);
  const { start, sleep } = world;
  world.start = async (command, args, options) => {
    const pid = await start(command, args, options);
    addPull(world, `fleet/${path.basename(options.cwd)}`);
    return pid;
  };
  world.sleep = async (ms) => {
    await sleep(ms);
    endAgents(10);
  };
  await fleet().run({ local: 1, cloud: 0, batch: 6 });
  expect(world.pulls.map(({ state }) => state)).toEqual(["MERGED", "MERGED"]);
  expect(world.printed.join("\n")).toContain("Tasks merged: 2 of 2");
});

test("report prints merges per hour, reverts, the median and the p90", async () => {
  [0, 30, 60, 120].forEach((minutes, index) => {
    addIssue(world, index + 1);
    addPull(world, `fleet/${index + 1}`, {
      state: "MERGED",
      mergeCommit: { oid: `x${index}` },
      mergedAt: new Date(world.clock + (60 + minutes) * MINUTE).toISOString(),
    });
  });
  await fleet().report();
  const text = world.printed.join("\n");
  expect(text).toContain("Merges per hour: 2.0, over 2 h 0 min");
  expect(text).toContain("Reverts: 0");
  expect(text).toContain("Brief to merge: median 105 min, p90 180 min");
});

describe("report --json", () => {
  const target = () => path.join(root, "content", "eval", "fleet.json");
  const elsewhere = () => path.join(root, "other.json");
  const from = (stateFile: string) =>
    createFleet(world as never, { stateFile }).report({ json: true });

  test("writes the numbers from another checkout's state", async () => {
    [0, 30, 60, 120].forEach((minutes, index) => {
      addIssue(world, index + 1);
      addPull(world, `fleet/${index + 1}`, {
        state: "MERGED",
        mergeCommit: { oid: `x${index}` },
        mergedAt: new Date(world.clock + (60 + minutes) * MINUTE).toISOString(),
      });
    });
    addIssue(world, 5);
    const state = JSON.stringify({
      reverts: [{ issue: 9, sha: "gone" }],
      secondSessions: 3,
    });
    writeFileSync(elsewhere(), state);
    await from(elsewhere());

    expect(
      FleetSchema.parse(JSON.parse(readFileSync(target(), "utf8"))),
    ).toEqual({
      tasks: { merged: 4, total: 5 },
      mergesPerHour: 2,
      reverts: 1,
      secondSessions: 3,
      minutesToMerge: { median: 105, p90: 180 },
    });
    expect(readFileSync(elsewhere(), "utf8")).toBe(state);
  });

  test("writes nothing without a state file or a merged task", async () => {
    await expect(from(elsewhere())).rejects.toThrow("doesn't exist");
    writeFileSync(elsewhere(), "{}");
    addIssue(world, 1);
    await expect(from(elsewhere())).rejects.toThrow("no task is merged");
    expect(existsSync(target())).toBe(false);
  });
});

test("only one command changes the fleet at a time", async () => {
  addIssue(world, 1);
  world.agents.set(process.pid, { began: "now", args: [], cwd: "" });
  mkdirSync(path.join(root, ".fleet"), { recursive: true });
  const lock = path.join(root, ".fleet", "lock");
  writeFileSync(lock, `${process.pid}\nnow`);
  await expect(dispatch()).rejects.toThrow("Another fleet command");
  writeFileSync(lock, `${process.pid}\nlong ago`);
  await dispatch(0);
  expect(existsSync(lock)).toBe(false);
});

describe("the real machine", () => {
  test("passes text as an argument, through no shell", async () => {
    const text = '$(echo no) `echo no`; "x"';
    const log = path.join(root, "log");
    const print = ["-e", "console.log(process.argv[1])", text];
    const result = await machine.run(process.execPath, print, { log });
    expect(result).toMatchObject({ code: 0, stdout: `${text}\n` });
    expect(readFileSync(log, "utf8")).toBe(`${text}\n`);
  });

  test("sets a variable for one command only", async () => {
    const print = ["-e", "console.log(process.env.DATABASE_URL)"];
    const env = { DATABASE_URL: "memory://gate" };
    const result = await machine.run(process.execPath, print, { env });
    expect(result.stdout).toBe("memory://gate\n");
    expect(process.env.DATABASE_URL).not.toBe("memory://gate");
  });

  test("reports a command that is missing or late", async () => {
    expect((await machine.run("no-such-command", [])).code).toBe(127);
    const wait = ["-e", "setTimeout(() => {}, 60_000)"];
    const late = await machine.run(process.execPath, wait, { timeout: 200 });
    expect(late.code).toBe(124);
  });

  test("starts an agent without the API key, and knows when it ended", async () => {
    process.env.ANTHROPIC_API_KEY = "test";
    try {
      const log = path.join(root, "agent");
      const script =
        "console.log(String(process.env.ANTHROPIC_API_KEY)); setTimeout(() => {}, 60_000)";
      const pid = await machine.start(process.execPath, ["-e", script], {
        cwd: root,
        log,
      });
      expect(await machine.began(pid)).not.toBe("");
      await expect
        .poll(() => readFileSync(log, "utf8"), { timeout: 5_000 })
        .toBe("undefined\n");
      machine.stop(pid);
      await expect.poll(() => machine.began(pid), { timeout: 5_000 }).toBe("");
    } finally {
      delete process.env.ANTHROPIC_API_KEY;
    }
  });
});
