import "server-only";

import { readdir, readFile } from "node:fs/promises";
import path from "node:path";

import matter from "gray-matter";
import { cacheLife } from "next/cache";
import { z } from "zod";

import { TEAMS } from "@/lib/request-model";

// Company policies live as Markdown files with YAML front matter in
// content/policies/<slug>.md. They change only with a deploy, so both readers
// are cached for the longest preset ("max") and the policy pages prerender
// at build time.

const POLICIES_DIR = path.join(process.cwd(), "content", "policies");

/** Lowercase words joined by single hyphens: `remote-work`, never `../x`. */
const SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export function isPolicySlug(slug: string): boolean {
  return SLUG_PATTERN.test(slug);
}

export const PolicyFrontMatterSchema = z.object({
  title: z.string().trim().min(1),
  team: z.enum(TEAMS),
  summary: z.string().trim().min(1),
  // YAML reads an unquoted 2026-10-14 as a Date; accept that or the string.
  updated: z.preprocess(
    (value) =>
      value instanceof Date && !Number.isNaN(value.getTime())
        ? value.toISOString().slice(0, 10)
        : value,
    z.iso.date("Use a YYYY-MM-DD date."),
  ),
});

export type PolicyFrontMatter = z.infer<typeof PolicyFrontMatterSchema>;
export type PolicySummary = PolicyFrontMatter & { slug: string };
export type Policy = PolicySummary & { body: string };

/** Parses one policy file's text; throws a readable error on bad front matter. */
export function parsePolicy(slug: string, source: string): Policy {
  // YAML only: gray-matter would otherwise run `---js` front matter as code.
  const { data, content } = matter(source, {
    language: "yaml",
    engines: {
      js: () => {
        throw new Error(
          `content/policies/${slug}.md: only YAML front matter is allowed`,
        );
      },
      javascript: () => {
        throw new Error(
          `content/policies/${slug}.md: only YAML front matter is allowed`,
        );
      },
    },
  });
  const result = PolicyFrontMatterSchema.safeParse(data);
  if (!result.success) {
    const problems = result.error.issues
      .map(
        (issue) =>
          `${issue.path.join(".") || "front matter"}: ${issue.message}`,
      )
      .join("; ");
    throw new Error(
      `Invalid front matter in content/policies/${slug}.md: ${problems}`,
    );
  }
  return { slug, ...result.data, body: content.trim() };
}

/** Every policy, sorted by title, without bodies. */
export async function listPolicies(): Promise<PolicySummary[]> {
  "use cache";
  cacheLife("max");
  const files = await readdir(POLICIES_DIR);
  const slugs = files
    .filter((file) => file.endsWith(".md"))
    .map((file) => file.slice(0, -".md".length))
    .filter(isPolicySlug);

  const policies = await Promise.all(
    slugs.map(async (slug) => {
      const source = await readFile(
        path.join(POLICIES_DIR, `${slug}.md`),
        "utf8",
      );
      const { title, team, summary, updated } = parsePolicy(slug, source);
      return { slug, title, team, summary, updated };
    }),
  );
  return policies.sort((a, b) => a.title.localeCompare(b.title));
}

/**
 * One policy, or undefined when the slug is not a valid slug or no such file
 * exists. The slug is checked before any file is read, so input like
 * `../package` can never reach the filesystem.
 */
export async function getPolicy(slug: string): Promise<Policy | undefined> {
  "use cache";
  cacheLife("max");
  if (!isPolicySlug(slug)) return undefined;

  let source: string;
  try {
    source = await readFile(path.join(POLICIES_DIR, `${slug}.md`), "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw error;
  }
  return parsePolicy(slug, source);
}
