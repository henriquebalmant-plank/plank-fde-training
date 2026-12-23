// Writes OpenCode's commands, .opencode/commands/<skill>.md, from the skills in
// .claude/skills. Run it with `pnpm sync:commands` whenever a skill changes.
import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import matter from "gray-matter";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const COMMANDS = path.join(ROOT, ".opencode", "commands");

/**
 * The names of the repository's skills. Git lists them, so a personal skill
 * that git ignores is left out and the result is the same on every machine.
 * @returns {string[]}
 */
export function skillNames() {
  const files = execFileSync(
    "git",
    [
      "ls-files",
      "--cached",
      "--others",
      "--exclude-standard",
      "--",
      ".claude/skills/*/SKILL.md",
    ],
    { cwd: ROOT, encoding: "utf8" },
  );
  return files
    .split("\n")
    .filter((file) => file && existsSync(path.join(ROOT, file)))
    .map((file) => path.basename(path.dirname(file)))
    .sort();
}

/**
 * The text of a skill's OpenCode command: the skill's own text, under the only
 * front matter key the two share.
 * @param {string} name
 * @returns {string}
 */
export function commandFor(name) {
  const file = path.join(ROOT, ".claude", "skills", name, "SKILL.md");
  const { data, content } = matter(readFileSync(file, "utf8"));
  if (typeof data.description !== "string") {
    throw new Error(`${file} has no description`);
  }
  return `---\ndescription: ${JSON.stringify(data.description)}\n---\n\n${content.trim()}\n`;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  rmSync(COMMANDS, { recursive: true, force: true });
  mkdirSync(COMMANDS, { recursive: true });
  for (const name of skillNames()) {
    writeFileSync(path.join(COMMANDS, `${name}.md`), commandFor(name));
    console.log(`.opencode/commands/${name}.md`);
  }
}
