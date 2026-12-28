// Holds docs/getting-started.md to the files it describes, so a changed
// version, script or variable fails here instead of misleading a new developer.
import { readFileSync } from "node:fs";

import { describe, expect, test } from "vitest";

const read = (file: string) =>
  readFileSync(new URL(`../${file}`, import.meta.url), "utf8");

const guide = () => read("docs/getting-started.md");

/** The fenced blocks and the code spans of a Markdown text. */
function code(markdown: string): string[] {
  const fence = /^ *```[^\n]*\n([\s\S]*?)^ *```/gm;
  const blocks = [...markdown.matchAll(fence)].map((match) => match[1]);
  const spans = [...markdown.replace(fence, "").matchAll(/`([^`]+)`/g)].map(
    (match) => match[1],
  );
  return [...blocks, ...spans];
}

type Manifest = {
  scripts: Record<string, string>;
  packageManager: string;
};

const manifest = (file: string) => JSON.parse(read(file)) as Manifest;

/** The commands of pnpm itself that a setup guide may use. */
const PNPM_COMMANDS = ["add", "dlx", "exec", "install", "run"];

describe("docs/getting-started.md", () => {
  test("names the pinned Node and pnpm versions", () => {
    const node = read(".nvmrc").trim();
    const pnpm = manifest("package.json").packageManager.replace("pnpm@", "");

    expect(guide()).toContain(`Node.js ${node}`);
    expect(guide()).toContain(`pnpm ${pnpm}`);
  });

  test("uses only commands that exist", () => {
    const app = manifest("package.json").scripts;
    const site = manifest("site/package.json").scripts;
    const commands = code(guide()).flatMap((text) => [
      ...text.matchAll(
        /\bpnpm[ \t]+(--filter[ \t]+\S+[ \t]+)?(?:run[ \t]+)?(\S+)/g,
      ),
    ]);

    expect(commands.length).toBeGreaterThan(0);
    const unknown = commands
      .filter(([, filter, name]) => {
        const scripts = filter ? site : app;
        return !Object.hasOwn(scripts, name) && !PNPM_COMMANDS.includes(name);
      })
      .map(([command]) => command);
    expect(unknown).toEqual([]);
  });

  test("names only variables that are documented", () => {
    const documented = new Set(
      [".env.example", "site/.env.example"].flatMap((file) =>
        [...read(file).matchAll(/^(?:# )?([A-Z][A-Z0-9_]*)=/gm)].map(
          (match) => match[1],
        ),
      ),
    );
    // .mcp.json reads it from the shell, so no .env.example has it.
    documented.add("GITHUB_MCP_PAT");
    const names = code(guide()).flatMap(
      (text) => text.match(/\b[A-Z][A-Z0-9]*_[A-Z0-9_]*/g) ?? [],
    );

    expect(names.length).toBeGreaterThan(0);
    expect(names.filter((name) => !documented.has(name))).toEqual([]);
  });
});
