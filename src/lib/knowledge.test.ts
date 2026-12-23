import { readdirSync } from "node:fs";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";

import { afterEach, describe, expect, test, vi } from "vitest";

import {
  getDocument,
  listDocuments,
  parseDocument,
  SECTIONS,
} from "./knowledge";

// Wrap the readers in spies that still read real files, so tests can check
// whether the filesystem was touched.
vi.mock("node:fs/promises", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:fs/promises")>();
  return {
    ...actual,
    readdir: vi.fn(actual.readdir),
    readFile: vi.fn(actual.readFile),
  };
});

afterEach(() => {
  vi.mocked(readdir).mockClear();
  vi.mocked(readFile).mockClear();
});

const ROOT = path.join(process.cwd(), "content", "knowledge");

describe("listDocuments", () => {
  test("lists every Markdown file of every section, sorted by path", async () => {
    // Read from disk without the slug filter, so a badly named file fails here
    // instead of being skipped in silence.
    const files = readdirSync(ROOT, { recursive: true, encoding: "utf8" })
      .filter((file) => file.endsWith(".md"))
      // The folder's instruction files for coding agents, not documents.
      .filter((file) => file !== "AGENTS.md" && file !== "CLAUDE.md")
      .map((file) => file.slice(0, -".md".length))
      .sort();

    const paths = (await listDocuments()).map((document) => document.path);
    expect(paths).toEqual(files);
  });

  test("reads only the sections it is asked for", async () => {
    const documents = await listDocuments(["policies", "policies"]);

    expect(documents.length).toBeGreaterThan(0);
    expect(new Set(documents.map((d) => d.section))).toEqual(
      new Set(["policies"]),
    );
    expect(new Set(documents.map((d) => d.path)).size).toBe(documents.length);
    expect(readdir).toHaveBeenCalledTimes(1);
    expect(await listDocuments([])).toEqual([]);
  });
});

describe("getDocument", () => {
  test("reads one document by its path", async () => {
    const document = await getDocument("policies/refunds");

    expect(document).toMatchObject({
      path: "policies/refunds",
      section: "policies",
      slug: "refunds",
      title: "Refunds",
      owner: "operations",
      updated: "2026-12-14",
      summary: expect.any(String),
    });
    expect(document?.body).toMatch(/^## Who can refund/);
  });

  test("returns undefined for a valid path with no file", async () => {
    expect(await getDocument("policies/no-such-policy")).toBeUndefined();
  });

  test.each([
    "",
    "refunds",
    "policies",
    "policies/",
    "/policies/refunds",
    "../package",
    "policies/../../package",
    "policies/..",
    "policies/refunds.md",
    "policies/Refunds",
    "policies/remote--work",
    "policies/refunds/",
    "policies/refunds\n",
    "secrets/refunds",
    "constructor/refunds",
    "CLAUDE",
  ])("rejects %j without touching the disk", async (bad) => {
    expect(await getDocument(bad)).toBeUndefined();
    expect(readFile).not.toHaveBeenCalled();
    expect(readdir).not.toHaveBeenCalled();
  });
});

describe("parseDocument", () => {
  const source = (...lines: string[]) =>
    ["---", ...lines, "---", "", "Body."].join("\n");

  test("requires a summary for policies only", () => {
    const text = source(
      "title: Snacks",
      "owner: people",
      "updated: 2026-12-01",
    );

    expect(() => parseDocument("policies", "snacks", text)).toThrow(
      /summary: /,
    );
    for (const section of SECTIONS.filter((s) => s !== "policies")) {
      expect(parseDocument(section, "snacks", text)).toEqual({
        path: `${section}/snacks`,
        section,
        slug: "snacks",
        title: "Snacks",
        owner: "people",
        updated: "2026-12-01",
        body: "Body.",
      });
    }
  });

  test("reports invalid front matter with the file and each field", () => {
    const text = source(
      "title: Snacks",
      "owner: kitchen",
      "updated: last week",
    );

    expect(() => parseDocument("policies", "snacks", text)).toThrow(
      /Invalid front matter in content\/knowledge\/policies\/snacks\.md: .*owner: .*updated: Use a YYYY-MM-DD date\..*summary: /,
    );
  });

  test("refuses JavaScript front matter instead of running it", () => {
    expect(() =>
      parseDocument("it", "evil", '---js\n{ title: "x" }\n---\nBody'),
    ).toThrow(
      "content/knowledge/it/evil.md: only YAML front matter is allowed",
    );
  });
});
