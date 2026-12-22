// The policies as /research reads them. It imports neither `server-only` nor
// `next/*`, and uses relative imports, so the terminal scripts (cli/) can load
// it as plain Node.
import {
  getDocument,
  listDocuments,
  type KnowledgeDocument,
} from "./knowledge";

/** What /research needs from the policies: a list and a body. */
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
