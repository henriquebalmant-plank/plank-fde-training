// The knowledge base: Markdown files in content/knowledge/<section>/<slug>.md.
// It imports neither `server-only` nor `next/*`, and uses relative imports, so
// the terminal scripts (cli/) can load it as plain Node.
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";

import matter from "gray-matter";
import { z } from "zod";

import { TEAMS } from "./request-model";

export const SECTIONS = ["policies", "manuals", "it", "faq", "people"] as const;
export type Section = (typeof SECTIONS)[number];

export type KnowledgeDocument = {
  /** "policies/refunds": section and slug, without .md. */
  path: string;
  section: Section;
  slug: string;
  title: string;
  /** One of TEAMS in request-model.ts. */
  owner: string;
  /** YYYY-MM-DD. */
  updated: string;
  /** One sentence; policies only. */
  summary?: string;
  /** Markdown, without the front matter. */
  body: string;
};

const ROOT = path.join(process.cwd(), "content", "knowledge");

/** Lowercase words joined by single hyphens: `remote-work`, never `../x`. */
const SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

const FrontMatterSchema = z.object({
  title: z.string().trim().min(1),
  owner: z.enum(TEAMS),
  // YAML reads an unquoted 2026-10-14 as a Date; accept that or the string.
  updated: z.preprocess(
    (value) =>
      value instanceof Date && !Number.isNaN(value.getTime())
        ? value.toISOString().slice(0, 10)
        : value,
    z.iso.date("Use a YYYY-MM-DD date."),
  ),
});

const PolicyFrontMatterSchema = FrontMatterSchema.extend({
  summary: z.string().trim().min(1),
});

/** Every document in `sections` (all by default), sorted by path. */
export async function listDocuments(
  sections: readonly Section[] = SECTIONS,
): Promise<KnowledgeDocument[]> {
  const documents = await Promise.all(
    [...new Set(sections)].map(async (section) => {
      const slugs = (await filesIn(section))
        .filter((file) => file.endsWith(".md"))
        .map((file) => file.slice(0, -".md".length))
        .filter((slug) => SLUG_PATTERN.test(slug));
      return Promise.all(slugs.map((slug) => read(section, slug)));
    }),
  );
  return documents
    .flat()
    .filter((document) => document !== undefined)
    .sort((a, b) => (a.path < b.path ? -1 : 1));
}

/**
 * One document, or undefined when there is none at `path`. The path is checked
 * before any file is read, so input like `policies/../../package` never
 * reaches the filesystem.
 */
export async function getDocument(
  path: string,
): Promise<KnowledgeDocument | undefined> {
  const [name, slug, ...rest] = path.split("/");
  const section = SECTIONS.find((known) => known === name);
  if (!section || !slug || rest.length > 0 || !SLUG_PATTERN.test(slug)) {
    return undefined;
  }
  return read(section, slug);
}

/** A section's file names; none when it has no folder yet. */
async function filesIn(section: Section): Promise<string[]> {
  try {
    return await readdir(path.join(ROOT, section));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw error;
  }
}

/** Reads one file. The caller has checked the slug. */
async function read(
  section: Section,
  slug: string,
): Promise<KnowledgeDocument | undefined> {
  let source: string;
  try {
    source = await readFile(path.join(ROOT, section, `${slug}.md`), "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw error;
  }
  return parseDocument(section, slug, source);
}

/** Parses one file's text; throws a readable error on bad front matter. */
export function parseDocument(
  section: Section,
  slug: string,
  source: string,
): KnowledgeDocument {
  const file = `content/knowledge/${section}/${slug}.md`;
  // YAML only: gray-matter would otherwise run `---js` front matter as code.
  const refuse = () => {
    throw new Error(`${file}: only YAML front matter is allowed`);
  };
  const { data, content } = matter(source, {
    language: "yaml",
    engines: { js: refuse, javascript: refuse },
  });
  const schema =
    section === "policies" ? PolicyFrontMatterSchema : FrontMatterSchema;
  const result = schema.safeParse(data);
  if (!result.success) {
    const problems = result.error.issues
      .map(
        (issue) =>
          `${issue.path.join(".") || "front matter"}: ${issue.message}`,
      )
      .join("; ");
    throw new Error(`Invalid front matter in ${file}: ${problems}`);
  }
  return {
    path: `${section}/${slug}`,
    section,
    slug,
    ...result.data,
    body: content.trim(),
  };
}
