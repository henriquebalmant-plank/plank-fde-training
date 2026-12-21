// Reading policy files without Next.js: the slug check, the front-matter
// schema, the parser, and a PolicySource over a folder. It imports neither
// `server-only` nor `next/*`, and uses relative imports, so the terminal chat
// (cli/chat.ts) can load it as plain Node. src/lib/policies.ts adds the cached
// readers the app uses.
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";

import matter from "gray-matter";
import { z } from "zod";

import { TEAMS } from "./request-model";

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

/** What the research chain needs from the policies: a list and a body. */
export type PolicySource = {
  /** Every policy's slug, title and one-sentence summary. */
  list(): Promise<Pick<PolicySummary, "slug" | "title" | "summary">[]>;
  /** One policy, or undefined when there is no policy with that slug. */
  read(slug: string): Promise<Policy | undefined>;
};

/**
 * A PolicySource over the Markdown files in `dir`. The slug is checked before
 * any file is read, so input like `../package` never reaches the filesystem.
 */
export function fsPolicySource(dir: string): PolicySource {
  const read = async (slug: string): Promise<Policy | undefined> => {
    if (!isPolicySlug(slug)) return undefined;
    let source: string;
    try {
      source = await readFile(path.join(dir, `${slug}.md`), "utf8");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
      throw error;
    }
    return parsePolicy(slug, source);
  };
  return {
    read,
    async list() {
      const slugs = (await readdir(dir))
        .filter((file) => file.endsWith(".md"))
        .map((file) => file.slice(0, -".md".length))
        .filter(isPolicySlug);
      const policies = await Promise.all(slugs.map(read));
      return policies
        .filter((p) => p !== undefined)
        .map(({ slug, title, summary }) => ({ slug, title, summary }))
        .sort((a, b) => a.title.localeCompare(b.title));
    },
  };
}

/** One policy that mentions the question's words. */
export type PolicyMatch = {
  slug: string;
  title: string;
  score: number;
  /** The matching body lines, in the policy's order. */
  lines: string[];
};

const TITLE_WEIGHT = 3;

/** The question's distinct words, lowercase, of 3 or more letters or digits. */
function searchWords(question: string): string[] {
  return [...new Set(question.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu))];
}

/**
 * The policies that mention the question's words, best match first. A body
 * line with any of the words counts once; each word in the title counts 3
 * times. Words match inside longer ones, so "refund" finds "Refunds". Equal
 * scores sort by title.
 */
export async function searchPolicies(
  question: string,
  source: PolicySource,
): Promise<PolicyMatch[]> {
  const words = searchWords(question);
  if (words.length === 0) return [];

  const matches = await Promise.all(
    (await source.list()).map(async ({ slug, title }) => {
      const body = (await source.read(slug))?.body ?? "";
      const lines = body
        .split("\n")
        .map((line) => line.trim())
        .filter((line) => {
          const text = line.toLowerCase();
          return words.some((word) => text.includes(word));
        });
      const heading = title.toLowerCase();
      const inTitle = words.filter((word) => heading.includes(word)).length;
      return {
        slug,
        title,
        score: lines.length + inTitle * TITLE_WEIGHT,
        lines,
      };
    }),
  );
  return matches
    .filter((match) => match.score > 0)
    .sort((a, b) => b.score - a.score || a.title.localeCompare(b.title));
}
