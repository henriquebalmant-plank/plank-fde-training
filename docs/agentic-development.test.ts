// Holds docs/agentic-development.md to the files it describes, so a command
// that can write, or that names something gone, fails here.
import { readFileSync } from "node:fs";

import { describe, expect, test } from "vitest";

const read = (file: string) =>
  readFileSync(new URL(`../${file}`, import.meta.url), "utf8");

const guide = () => read("docs/agentic-development.md");

const FLEET_COMMANDS = ["file", "dispatch", "status", "merge", "run", "report"];

describe("docs/agentic-development.md", () => {
  test("denies edits and shell in the OpenCode check", () => {
    const json = /OPENCODE_CONFIG_CONTENT='([^']*)'/.exec(guide())?.[1];

    expect(json).toBeDefined();
    expect(JSON.parse(json!)).toMatchObject({
      permission: { edit: "deny", bash: "deny" },
    });
  });

  test("names every fleet command", () => {
    // The comment at the top of the script, before its first import.
    const usage = read("scripts/fleet.mjs").split(/^import /m)[0];

    for (const command of FLEET_COMMANDS) {
      const call = new RegExp(`scripts/fleet\\.mjs ${command}\\b`);
      expect(guide()).toMatch(call);
      expect(usage).toMatch(call);
    }
  });

  test("names a Codex profile that exists", () => {
    const profiles = [...guide().matchAll(/--permission-profile\s+(\S+)/g)].map(
      (match) => match[1],
    );
    const config = read(".codex/config.toml").split(/\r?\n/);

    expect(profiles.length).toBeGreaterThan(0);
    for (const profile of profiles) {
      expect(config).toContain(`[permissions.${profile}]`);
    }
  });
});
