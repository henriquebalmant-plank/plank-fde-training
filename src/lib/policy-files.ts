// The policies as /research, the investigation agent and the policy explainer
// read them, with a keyword search. It imports neither `server-only` nor
// `next/*`, and uses relative imports, so the terminal scripts (cli/) can load
// it as plain Node.
import {
  getDocument,
  listDocuments,
  type KnowledgeDocument,
} from "./knowledge";

/** What those three need from the policies: a list and a body. */
export type PolicySource = {
  /** Every policy's slug, title and one-sentence summary. */
  list(): Promise<{ slug: string; title: string; summary: string }[]>;
  /** One policy, or undefined when there is no policy with that slug. */
  read(
    slug: string,
  ): Promise<Pick<KnowledgeDocument, "title" | "body"> | undefined>;
};

/** The knowledge base's `policies` section. */
export const policySource: PolicySource = {
  async list() {
    return (await listDocuments(["policies"]))
      .map(({ slug, title, summary = "" }) => ({ slug, title, summary }))
      .sort((a, b) => a.title.localeCompare(b.title));
  },
  read: (slug) => getDocument(`policies/${slug}`),
};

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
