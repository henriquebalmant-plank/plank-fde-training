import "server-only";

import { readdir, readFile } from "node:fs/promises";
import path from "node:path";

import { cacheLife } from "next/cache";

import {
  isPolicySlug,
  parsePolicy,
  searchPolicies as searchPolicySource,
  type Policy,
  type PolicyMatch,
  type PolicySummary,
} from "@/lib/policy-files";

// Company policies live as Markdown files with YAML front matter in
// content/policies/<slug>.md. They change only with a deploy, so both readers
// are cached for the longest preset ("max") and the policy pages prerender
// at build time.

const POLICIES_DIR = path.join(process.cwd(), "content", "policies");

export {
  isPolicySlug,
  parsePolicy,
  PolicyFrontMatterSchema,
  type Policy,
  type PolicyFrontMatter,
  type PolicyMatch,
  type PolicySummary,
} from "@/lib/policy-files";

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

/** The policies that mention the question's words, best match first. */
export function searchPolicies(question: string): Promise<PolicyMatch[]> {
  return searchPolicySource(question, { list: listPolicies, read: getPolicy });
}
