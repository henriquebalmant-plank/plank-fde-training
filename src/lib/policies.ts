import "server-only";

import { cacheLife } from "next/cache";

import {
  getDocument,
  listDocuments,
  type KnowledgeDocument,
} from "@/lib/knowledge";
import type { Team } from "@/lib/request-model";

// The `policies` section of the knowledge base, for the policy pages. The
// files change only with a deploy, so both readers are cached for the longest
// preset ("max") and the pages prerender at build time.

export type Policy = KnowledgeDocument & { owner: Team; summary: string };
export type PolicySummary = Omit<Policy, "path" | "section" | "body">;

/** Every policy, sorted by title, without bodies. */
export async function listPolicies(): Promise<PolicySummary[]> {
  "use cache";
  cacheLife("max");
  // knowledge.ts has checked that each policy has a known owner and a summary.
  const policies = (await listDocuments(["policies"])) as Policy[];
  return policies
    .map(({ slug, title, owner, summary, updated }) => ({
      slug,
      title,
      owner,
      summary,
      updated,
    }))
    .sort((a, b) => a.title.localeCompare(b.title));
}

/** One policy, or undefined when the slug is invalid or has no file. */
export async function getPolicy(slug: string): Promise<Policy | undefined> {
  "use cache";
  cacheLife("max");
  return (await getDocument(`policies/${slug}`)) as Policy | undefined;
}
