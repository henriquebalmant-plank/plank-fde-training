// The two tools that read the company policies, shared by the agents that need
// them. Their return types are inferred so `input.shape` keeps its fields. This
// file imports neither `server-only` nor `@/lib/config` and uses relative
// imports, because the terminal chat (cli/chat.ts) loads it as plain Node.
import { z } from "zod";

import { searchPolicies, type PolicySource } from "./policy-files";
import { tool } from "./tools/define";

async function slugList(policies: PolicySource): Promise<string> {
  return (await policies.list()).map((policy) => policy.slug).join(", ");
}

/** search_knowledge_base: finds the policies that match a question. */
export function searchKnowledgeBase(policies: PolicySource) {
  return tool({
    name: "search_knowledge_base",
    description:
      "Search the company policies by keyword. Call it first, and again with other words if the results miss. " +
      'Example: {"question": "refund approval limit"}. Returns the matching policies, best first, each with its ' +
      "slug, title and matching lines; call read_policy with a slug to read the whole policy.",
    input: z.object({
      question: z
        .string()
        .trim()
        .min(1)
        .describe("The question, or the words to look for"),
    }),
    async run({ question }) {
      const matches = await searchPolicies(question, policies);
      if (matches.length === 0) {
        return `No policy matches "${question}". Policies you can read: ${await slugList(policies)}.`;
      }
      return matches
        .map(({ slug, title, lines }) =>
          [`${slug}: ${title}`, ...lines.map((line) => `  ${line}`)].join("\n"),
        )
        .join("\n\n");
    },
  });
}

/** read_policy: one policy in full, by slug. */
export function readPolicy(policies: PolicySource) {
  return tool({
    name: "read_policy",
    description:
      "Read one company policy in full. Call it for each policy that search_knowledge_base shows as relevant, " +
      'before you rely on it. Example: {"slug": "refunds"}. Returns the title and the text.',
    input: z.object({
      slug: z.string().describe("The slug from search_knowledge_base"),
    }),
    async run({ slug }) {
      const policy = await policies.read(slug);
      if (!policy) {
        throw new Error(
          `There is no policy "${slug}". Use one of: ${await slugList(policies)}.`,
        );
      }
      return `# ${policy.title}\n\n${policy.body}`;
    },
  });
}
