// .github/workflows/eval.yml spends money and holds a key, and only GitHub runs
// it. These tests read it as text, so they need no YAML package.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { describe, expect, test } from "vitest";

const read = () =>
  readFileSync(
    fileURLToPath(new URL("../.github/workflows/eval.yml", import.meta.url)),
    "utf8",
  )
    // A comment must not satisfy a test.
    .replace(/^\s*#.*\n/gm, "");

const indentOf = (line: string) => line.length - line.trimStart().length;

/** The lines under `key:` at this indentation, the key's own line included. */
function block(text: string, key: string, indent: number): string {
  const lines = text.split("\n");
  const start = lines.findIndex((line) =>
    line.startsWith(`${" ".repeat(indent)}${key}:`),
  );
  if (start === -1) return "";
  const length = lines
    .slice(start + 1)
    .findIndex((line) => line.trim() !== "" && indentOf(line) <= indent);
  return lines
    .slice(start, length === -1 ? undefined : start + 1 + length)
    .join("\n");
}

const job = (name: string) => block(block(read(), "jobs", 0), name, 2);

const steps = (name: string) =>
  job(name)
    .split(/^ {6}- /m)
    .slice(1);

/** The one step of a job that has this text. */
function step(name: string, text: string): string {
  const found = steps(name).filter((one) => one.includes(text));
  expect(found, `one step of ${name} with "${text}"`).toHaveLength(1);
  return found[0];
}

const position = (name: string, text: string) =>
  steps(name).indexOf(step(name, text));

describe(".github/workflows/eval.yml", () => {
  test("gates pull requests on the smoke set", () => {
    const trigger = block(block(read(), "on", 0), "pull_request", 2);
    const paths = [...trigger.matchAll(/^ {6}- "(.+)"$/gm)].map(
      ([, one]) => one,
    );
    expect(paths).toEqual(
      expect.arrayContaining([
        ".github/workflows/eval.yml",
        // The prompt, the tools, the models and the evals' code.
        "src/lib/**",
        "cli/**",
        // The customers, and the settings, which pick the models.
        "content/customers/**",
        "content/defaults.json",
        "src/lib/settings.ts",
        // The evals' cases and the knowledge base.
        "content/eval/**",
        "content/knowledge/**",
        "content/knowledge-*/**",
        // The versions of the SDKs.
        "pnpm-lock.yaml",
      ]),
    );

    const run = step("gate", "pnpm eval ");
    expect(run).toContain(
      'run: pnpm eval --task all --smoke --gate --report "$RUNNER_TEMP/eval.md"\n',
    );
    // The job fails when the gate does.
    expect(job("gate")).not.toContain("continue-on-error");
    expect(run).not.toContain("||");

    // Extraction needs Chrome: find out before paying for the other tasks.
    expect(position("gate", "google-chrome --version")).toBeLessThan(
      position("gate", "pnpm eval "),
    );
  });

  test("updates one comment, also after a failure", () => {
    const comment = step("gate", "gh api");
    expect(comment).toContain("if: ${{ !cancelled() }}");
    expect(position("gate", "gh api")).toBeGreaterThan(
      position("gate", "pnpm eval "),
    );
    expect(comment).toContain("$RUNNER_TEMP/eval.md");
    expect(comment).toContain("<!-- workbot-evals -->");
    // Finds the old comment, then changes it, and posts only without one.
    expect(comment).toContain('startswith(\\"$MARKER\\")');
    expect(comment).toContain("--method PATCH");
    expect(comment).toContain("--method POST");
    expect(comment).toContain("GH_TOKEN: ${{ github.token }}");
    // An expression in a script would put its value into the shell's code.
    expect(comment.slice(comment.indexOf("run: |"))).not.toContain("${{");
  });

  test("runs at night only when it is switched on", () => {
    const on = block(read(), "on", 0);
    expect(on).toMatch(/schedule:\n\s+- cron: /);
    expect(on).toContain("workflow_dispatch:");
    expect(job("nightly")).toContain(
      "github.event_name == 'workflow_dispatch' ||\n      (github.event_name == 'schedule' && vars.EVAL_NIGHTLY == 'on')",
    );
    expect(job("gate")).toContain("github.event_name == 'pull_request' &&");

    expect(step("nightly", "actions/checkout")).toContain("ref: main");
    expect(step("nightly", "pnpm eval ")).toContain(
      "run: pnpm eval --task all --record\n",
    );
    const commit = step("nightly", "git push");
    expect(commit.match(/git add .*/g)).toEqual([
      "git add content/eval/scoreboard.jsonl",
    ]);
    expect(commit).not.toMatch(/git commit .*(-a\b|--all)/);
    expect(commit).toContain("git push origin HEAD:main");
  });

  test("keeps the key and the permissions narrow", () => {
    const text = read();
    expect(text).not.toContain("pull_request_target");
    expect(block(text, "permissions", 0).trim()).toBe(
      "permissions:\n  contents: read",
    );

    const permissions = (name: string) =>
      block(job(name), "permissions", 4).trim().split(/\n\s+/);
    expect(permissions("gate")).toEqual([
      "permissions:",
      "contents: read",
      "pull-requests: write",
    ]);
    expect(permissions("nightly")).toEqual(["permissions:", "contents: write"]);
    expect(text.match(/: write\b/g)).toHaveLength(2);
    // The pull request's code runs in this job: leave it no token in git.
    expect(step("gate", "actions/checkout")).toContain(
      "persist-credentials: false",
    );

    expect(job("gate")).toContain(
      "github.event.pull_request.head.repo.full_name == github.repository",
    );
    expect(job("gate")).toContain(
      "github.event.pull_request.user.login != 'dependabot[bot]'",
    );

    // The key, only in the two steps that run the evals, and no other secret.
    expect(text.match(/secrets\b.*/g)).toEqual([
      "secrets.ANTHROPIC_API_KEY }}",
      "secrets.ANTHROPIC_API_KEY }}",
    ]);
    for (const name of ["gate", "nightly"]) {
      const run = step(name, "pnpm eval ");
      expect(run).toContain(
        "ANTHROPIC_API_KEY: ${{ secrets.ANTHROPIC_API_KEY }}",
      );
      expect(run).toContain("DATABASE_URL: memory://");
      expect(job(name)).toMatch(/^ {4}timeout-minutes: \d+$/m);
    }

    // A newer push cancels a pull request's run, and never a nightly.
    const concurrency = block(text, "concurrency", 0);
    expect(concurrency).toContain("github.event.pull_request.number");
    expect(concurrency).toContain(
      "cancel-in-progress: ${{ github.event_name == 'pull_request' }}",
    );
  });
});
