// The tools that explore the knowledge base the way a person browses files:
// find, ls, cat and grep, limited to the sections they are given. The chats
// and the agents share them. This file imports neither `server-only` nor
// `@/lib/config` and uses relative imports, because the terminal scripts
// (cli/) load it as plain Node.
import { z } from "zod";

import { customer } from "./customer";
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
import type { Role } from "./roles";
import { tool, type Tool } from "./tool";
import type { Query } from "./tools";

/** The sections a customer may read. */
export const customerSections: readonly Section[] = customer.customerSections;

export type KnowledgeOptions = {
  db: Query;
  /** Without one, find matches words only. */
  embedder?: Embedder;
  /** What the tools can see; every section by default. */
  sections?: readonly Section[];
};

/** Anyone may read a customer's sections; any other section needs a viewer. */
export function accessTo(sections: readonly Section[]): Role {
  return sections.every((name) => customerSections.includes(name))
    ? "public"
    : "viewer";
}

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

  const access = accessTo(sections);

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
      access,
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
      access,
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
      access,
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
        const chunk = chunkAt(document, target.heading);
        return `${about}\n${document.path}#${chunk.heading}\n\n${chunk.text}`;
      },
    }),
    tool({
      name: "grep",
      access,
      description:
        "Search the documents' text for an exact phrase or a regular expression. Call it for a figure, a code or a name " +
        "that find may miss, or to see everywhere a term appears. " +
        'Examples: {"pattern": "\\\\$200"}, {"pattern": "support lead", "path": "policies"}, ' +
        '{"pattern": "approv", "path": "policies/refunds#Approval limits"}. ' +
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
          .describe(
            "Search only this section, document or path#heading; leave it out for everything",
          ),
      }),
      async run({ pattern, path }) {
        const target = locate(path);
        const section = sections.find((name) => name === target.path);
        // Only a document has headings, so a heading anywhere else is refused.
        const document =
          target.heading || (target.path && !section)
            ? await open(target.path)
            : undefined;
        const heading =
          document && target.heading
            ? chunkAt(document, target.heading).heading
            : undefined;
        const found = await grep(pattern, {
          path: document?.path,
          sections: section ? [section] : sections,
        });
        // Narrowed before the cap, so other headings' lines don't use it up.
        const lines = heading
          ? found.filter((line) => line.heading === heading)
          : found;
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

/** The section of `document` under `heading`, ignoring case. */
function chunkAt(document: KnowledgeDocument, heading: string) {
  const wanted = heading.toLowerCase();
  const chunk = chunksOf(document).find(
    (candidate) => candidate.heading.toLowerCase() === wanted,
  );
  if (!chunk) {
    throw new Error(
      `${document.path} has no heading "${heading}". Use one of:\n${headingsOf(document)}`,
    );
  }
  return chunk;
}

function headingsOf(document: KnowledgeDocument): string {
  return chunksOf(document)
    .map(({ path, heading }) => `${path}#${heading}`)
    .join("\n");
}
