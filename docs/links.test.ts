import { existsSync, readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { expect, test } from "vitest";

const DOCS = fileURLToPath(new URL(".", import.meta.url));
const ROOT = path.join(DOCS, "..");

// It quotes commands and files that don't exist yet.
const UNCHECKED = new Set(["fleet-tasks.md"]);

const PNPM_COMMANDS = new Set([
  "add",
  "approve-builds",
  "audit",
  "config",
  "create",
  "dedupe",
  "dlx",
  "exec",
  "fetch",
  "i",
  "import",
  "init",
  "install",
  "licenses",
  "link",
  "list",
  "ls",
  "outdated",
  "pack",
  "patch",
  "prune",
  "publish",
  "rebuild",
  "remove",
  "self-update",
  "setup",
  "store",
  "update",
  "why",
]);

const documents = readdirSync(DOCS, { recursive: true, encoding: "utf8" })
  .filter((name) => name.endsWith(".md") && !UNCHECKED.has(name))
  .sort();

/** Splits Markdown into its prose and the contents of its code. */
function parse(markdown: string) {
  const prose: string[] = [];
  const code: string[] = [];
  let fence = "";
  for (const line of markdown.split("\n")) {
    const marker = /^\s*(`{3,}|~{3,})/.exec(line)?.[1];
    if (fence) {
      if (marker?.startsWith(fence)) fence = "";
      else code.push(line);
    } else if (marker) {
      fence = marker;
    } else {
      prose.push(line);
    }
  }
  const text = prose.join("\n");
  const spans = /(`+)([\s\S]*?[^`])\1(?!`)/g;
  for (const match of text.matchAll(spans)) code.push(match[2]);
  return { prose: text, withoutCode: text.replace(spans, ""), code };
}

/** The targets of inline links, images and reference definitions. */
function links(file: string) {
  const { withoutCode } = parse(readFileSync(file, "utf8"));
  const targets = [
    /\]\(\s*<?([^)\s>]+)/g,
    /^ {0,3}\[[^\]^]+\]:\s*<?([^\s>]+)/gm,
  ].flatMap((pattern) =>
    Array.from(withoutCode.matchAll(pattern), (match) => match[1]),
  );
  // An address with a scheme or a host is external.
  return targets
    .filter((target) => !/^([a-z][a-z\d+.-]*:|\/\/)/i.test(target))
    .map((target) => {
      const [address, anchor] = target.split("#");
      const relative = decodeURIComponent(address);
      // GitHub reads a leading slash as the root of the repository.
      const to = !relative
        ? file
        : relative.startsWith("/")
          ? path.join(ROOT, relative)
          : path.resolve(path.dirname(file), relative);
      return { target, to, anchor };
    });
}

/** The anchors GitHub gives the headings of a Markdown file. */
function anchors(file: string) {
  const { prose } = parse(readFileSync(file, "utf8"));
  const seen = new Set<string>();
  for (const [, heading] of prose.matchAll(/^ {0,3}#{1,6}\s+(.+?)[\s#]*$/gm)) {
    const slug = heading
      .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
      .toLowerCase()
      .replace(/[^\p{L}\p{M}\p{N}_\- ]/gu, "")
      .replaceAll(" ", "-");
    let unique = slug;
    for (let n = 1; seen.has(unique); n++) unique = `${slug}-${n}`;
    seen.add(unique);
  }
  return seen;
}

test("lists the documents in the index", () => {
  const listed = links(path.join(DOCS, "README.md")).map(({ to }) =>
    path.relative(DOCS, to),
  );

  expect(listed).toEqual(
    expect.arrayContaining([
      "agentic-development.md",
      "architecture.md",
      "backlog.md",
      "design/brief-a.md",
      "retrieval-comparison.md",
    ]),
  );
});

test("has no broken relative link or anchor", () => {
  const broken = documents.flatMap((name) =>
    links(path.join(DOCS, name))
      .filter(({ to, anchor }) => {
        if (!existsSync(to)) return true;
        // Only a Markdown file has headings to check an anchor against.
        if (!anchor || !to.endsWith(".md")) return false;
        return !anchors(to).has(decodeURIComponent(anchor));
      })
      .map(({ target }) => `${name}: ${target}`),
  );

  expect(broken).toEqual([]);
});

test("names only pnpm scripts that exist", () => {
  const { scripts } = JSON.parse(
    readFileSync(path.join(ROOT, "package.json"), "utf8"),
  ) as { scripts: Record<string, string> };
  // Flags, `--filter <package>` and `run` come before the name.
  const command =
    /(?<![\w-])pnpm[ \t]+(?:(?:--filter[ \t]+\S+|-\S+|run)[ \t]+)*([a-z][\w:-]*)/g;

  const unknown = documents.flatMap((name) =>
    parse(readFileSync(path.join(DOCS, name), "utf8"))
      .code.flatMap((code) => Array.from(code.matchAll(command), (m) => m[1]))
      .filter(
        (script) =>
          !Object.hasOwn(scripts, script) && !PNPM_COMMANDS.has(script),
      )
      .map((script) => `${name}: pnpm ${script}`),
  );

  expect(unknown).toEqual([]);
});
