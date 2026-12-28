import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, test } from "vitest";

import { commandFor, skillNames } from "./sync-commands.mjs";

const ROOT = fileURLToPath(new URL("..", import.meta.url));

function read(...parts: string[]) {
  return readFileSync(path.join(ROOT, ...parts), "utf8");
}

function parseJsonc(text: string): unknown {
  let stripped = "";
  let inString = false;
  let escaped = false;
  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    const next = text[i + 1];
    if (inString) {
      stripped += char;
      if (escaped) escaped = false;
      else if (char === "\\") escaped = true;
      else if (char === '"') inString = false;
      continue;
    }
    if (char === '"') {
      inString = true;
      stripped += char;
    } else if (char === "/" && next === "/") {
      while (i < text.length && text[i] !== "\n") i++;
      stripped += "\n";
    } else if (char === "/" && next === "*") {
      i += 2;
      while (i < text.length && !(text[i] === "*" && text[i + 1] === "/")) {
        i++;
      }
      i++;
    } else {
      stripped += char;
    }
  }
  let json = "";
  inString = false;
  escaped = false;
  for (let i = 0; i < stripped.length; i++) {
    const char = stripped[i];
    if (inString) {
      json += char;
      if (escaped) escaped = false;
      else if (char === "\\") escaped = true;
      else if (char === '"') inString = false;
      continue;
    }
    if (char === '"') {
      inString = true;
      json += char;
    } else if (char === ",") {
      let j = i + 1;
      while (j < stripped.length && /\s/.test(stripped[j])) j++;
      if (stripped[j] !== "}" && stripped[j] !== "]") json += char;
    } else {
      json += char;
    }
  }
  return JSON.parse(json);
}

const opencode = parseJsonc(read("opencode.jsonc")) as {
  instructions: string[];
  mcp: Record<string, unknown>;
  permission: Record<string, unknown>;
};

describe("agent configuration", () => {
  test("names the same MCP servers in every tool's config", () => {
    const claude = JSON.parse(read(".mcp.json")) as {
      mcpServers: Record<string, unknown>;
    };
    const codex = [
      ...read(".codex", "config.toml").matchAll(
        /^\[mcp_servers\.([^\]]+)\]\s*$/gm,
      ),
    ].map((match) => match[1].trim());

    const expected = Object.keys(claude.mcpServers).sort();
    expect(Object.keys(opencode.mcp).sort()).toEqual(expected);
    expect(codex.sort()).toEqual(expected);
  });

  test("has OpenCode ask before it uses an MCP server's tools", () => {
    for (const server of Object.keys(opencode.mcp)) {
      expect(opencode.permission[`${server}_*`]).toBe("ask");
    }
  });

  // With any argument allowed, `--output` writes any file without asking.
  // `git diff --no-index` on a folder prints the env files in it, and Claude
  // Code allows that by itself, so it needs a deny rule.
  test("keeps git from writing files or reading env files", () => {
    const { permissions } = JSON.parse(read(".claude", "settings.json")) as {
      permissions: { allow: string[]; deny: string[] };
    };
    for (const rule of permissions.allow) {
      expect(rule).not.toMatch(/^Bash\(git (diff|log|show)\b.*\*/);
    }
    expect(permissions.deny).toContain("Bash(git *--no-index*)");
  });

  test("makes every nested AGENTS.md an OpenCode instruction with a CLAUDE.md", () => {
    const nested = execFileSync(
      "git",
      [
        "ls-files",
        "--cached",
        "--others",
        "--exclude-standard",
        "--",
        "*AGENTS.md",
      ],
      { cwd: ROOT, encoding: "utf8" },
    )
      .split("\n")
      .filter((file) => file && file !== "AGENTS.md")
      .filter((file) => existsSync(path.join(ROOT, file)))
      .sort();

    expect(nested.length).toBeGreaterThan(0);
    for (const file of nested) {
      expect(opencode.instructions).toContain(file);
      const claude = path.join(path.dirname(file), "CLAUDE.md");
      expect(existsSync(path.join(ROOT, claude))).toBe(true);
      expect(read(claude).trim()).toBe("@AGENTS.md");
    }
  });

  test("enables every committed skill in Codex's config", () => {
    const configured = [
      ...read(".codex", "config.toml").matchAll(
        /^path\s*=\s*"\.\.\/\.claude\/skills\/([^/"]+)\/SKILL\.md"\s*$/gm,
      ),
    ].map((match) => match[1]);

    for (const name of skillNames()) {
      expect(configured).toContain(name);
    }
  });

  // Claude Code counts arguments from $0 and OpenCode from $1.
  test("uses no numbered arguments in a skill", () => {
    for (const name of skillNames()) {
      expect(commandFor(name)).not.toMatch(/\$\d/);
    }
  });

  test("keeps .opencode/commands in sync with the committed skills", () => {
    const skills = skillNames();
    const files = readdirSync(path.join(ROOT, ".opencode", "commands")).sort();
    expect(files).toEqual(skills.map((name) => `${name}.md`).sort());

    for (const name of skills) {
      expect(read(".opencode", "commands", `${name}.md`)).toBe(
        commandFor(name),
      );
    }
  });
});
