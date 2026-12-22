// The tools that explore the knowledge base the way a person browses files:
// find, ls, cat and grep, limited to the sections they are given. Below them,
// the two policy tools the agents still use. This file imports neither `server-only` nor `@/lib/config` and uses relative
// imports, because the terminal chat (cli/chat.ts) loads it as plain Node.
import { z } from "zod";

import type { Embedder } from "./embeddings";
import {
  SECTIONS,
  chunksOf,
  find,
  getDocument,
  grep,
  listDocuments,
  type KnowledgeDocument,
  type Section,
} from "./knowledge";
import { searchPolicies, type PolicySource } from "./policy-files";
import { tool, type Tool } from "./tool";
import type { Query } from "./tools";

/** The sections a customer may read. */
export const customerSections = [
  "faq",
  "policies",
] as const satisfies readonly Section[];

export type KnowledgeOptions = {
  db: Query;
  /** Without one, find matches words only. */
  embedder?: Embedder;
  /** What the tools can see; every section by default. */
  sections?: readonly Section[];
};

/** The most lines and characters of matches grep returns. */
export const MAX_GREP_LINES = 50;
export const MAX_GREP_CHARS = 6_000;

/**
 * find, ls, cat and grep. A path outside `sections` fails exactly like a path
 * that doesn't exist, so the tools never reveal what else there is. The
 * descriptions name only sections every caller has.
 */
export function knowledgeTools(options: KnowledgeOptions): Tool[] {
  const { db, embedder, sections = SECTIONS } = options;

  /** The document at `path`, if the caller may see it. */
  async function open(path: string): Promise<KnowledgeDocument> {
    const document = sections.some((name) => path.startsWith(`${name}/`))
      ? await getDocument(path)
      : undefined;
    if (!document) throw new Error(`There is no document at "${path}".`);
    return document;
  }

  return [
    tool({
      name: "find",
      description:
        "Search the knowledge base. Call it first for any question the company's documents may answer, " +
        "and again with other words if the results miss. " +
        'Example: {"query": "refund approval limit"}. Returns the 10 best sections, best first, as path#heading ' +
        "with a score; read one with cat before you rely on it.",
      input: z.object({
        query: z
          .string()
          .trim()
          .min(1)
          .max(400)
          .describe("The question, or the words to look for"),
      }),
      async run({ query }) {
        const { mode, matches } = await find(db, query, {
          embedder,
          sections,
          limit: 10,
        });
        if (matches.length === 0) {
          return `Nothing matches "${query}" (searched by ${mode}). Try other words, or browse with ls.`;
        }
        return [
          `Searched by ${mode}. Best first:`,
          ...matches.map(
            ({ path, heading, score }) =>
              `${path}#${heading} (score ${score.toFixed(3)})`,
          ),
        ].join("\n");
      },
    }),
    tool({
      name: "ls",
      description:
        "List what the knowledge base holds. Call it to see what there is, or a document's headings before you read it. " +
        'Examples: {} lists the sections, {"path": "policies"} a section\'s documents, ' +
        '{"path": "policies/refunds"} a document\'s headings.',
      input: z.object({
        path: z
          .string()
          .default("")
          .describe("A section or a document; leave it out for the root"),
      }),
      async run({ path }) {
        const target = locate(path).path;
        if (target === "" || target === ".") {
          return sections.map((name) => `${name}/`).join("\n");
        }
        const section = sections.find((name) => name === target);
        if (section) {
          const documents = await listDocuments([section]);
          return (
            documents.map((d) => `${d.path}: ${d.title}`).join("\n") ||
            `${section}/ has no documents.`
          );
        }
        return headingsOf(await open(target));
      },
    }),
    tool({
      name: "cat",
      description:
        "Read one section of a document, or a whole document. Call it on what find, ls or grep shows as relevant, " +
        "before you answer from it. " +
        'Examples: {"path": "policies/refunds#Approval limits"} reads one section, {"path": "policies/refunds"} the whole document.',
      input: z.object({
        path: z.string().describe("path#heading, or a document's path"),
      }),
      async run({ path }) {
        const target = locate(path);
        const document = await open(target.path);
        const { title, owner, updated, body } = document;
        const about = `${title} (${document.path}, owner: ${owner}, updated ${updated})`;
        if (!target.heading) return `${about}\n\n${body}`;
        const wanted = target.heading.toLowerCase();
        const chunk = chunksOf(document).find(
          ({ heading }) => heading.toLowerCase() === wanted,
        );
        if (!chunk) {
          throw new Error(
            `${document.path} has no heading "${target.heading}". Use one of:\n${headingsOf(document)}`,
          );
        }
        return `${about}\n${document.path}#${chunk.heading}\n\n${chunk.text}`;
      },
    }),
    tool({
      name: "grep",
      description:
        "Search the documents' text for an exact phrase or a regular expression. Call it for a figure, a code or a name " +
        "that find may miss, or to see everywhere a term appears. " +
        'Examples: {"pattern": "\\\\$200"}, {"pattern": "support lead", "path": "policies/refunds"}. ' +
        "Returns the matching lines as path#heading: line.",
      input: z.object({
        pattern: z
          .string()
          .min(1)
          .max(200)
          .describe("A regular expression; escape characters such as $ and ."),
        path: z
          .string()
          .default("")
          .describe("Search only this document; leave it out for all of them"),
      }),
      async run({ pattern, path }) {
        const target = locate(path).path;
        const lines = await grep(pattern, {
          path: target ? (await open(target)).path : undefined,
          sections,
        });
        if (lines.length === 0) return `No line matches ${pattern}.`;
        const shown: string[] = [];
        let chars = 0;
        for (const { path, heading, line } of lines) {
          const text = `${path}#${heading}: ${line.trim()}`;
          chars += text.length;
          // The first line always shows, however long it is.
          if (shown.length === MAX_GREP_LINES) break;
          if (shown.length > 0 && chars > MAX_GREP_CHARS) break;
          shown.push(text);
        }
        if (shown.length < lines.length) {
          shown.push(
            `[cut: ${shown.length} of ${lines.length} matching lines shown; use a narrower pattern or one document]`,
          );
        }
        return shown.join("\n");
      },
    }),
  ];
}

/** Splits "policies/refunds#Approval limits", forgiving stray slashes and #s. */
function locate(input: string): { path: string; heading?: string } {
  const at = input.indexOf("#");
  const path = at === -1 ? input : input.slice(0, at);
  const heading = at === -1 ? "" : input.slice(at).replace(/^[#\s]+/, "");
  return {
    path: path.trim().replace(/^\/+|\/+$/g, ""),
    heading: heading.trim() || undefined,
  };
}

function headingsOf(document: KnowledgeDocument): string {
  return chunksOf(document)
    .map(({ path, heading }) => `${path}#${heading}`)
    .join("\n");
}

// --- Policy tools, replaced by the four above in WB-71 -----------------------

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
