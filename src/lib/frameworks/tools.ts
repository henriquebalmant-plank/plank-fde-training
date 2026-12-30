// The research agent's 4 tools, defined once so that each framework wraps the
// same agent. The terminal scripts load this file as plain Node, so it uses
// relative imports and reads no environment variables.
import { z } from "zod";

import { SECTIONS, find, getDocument } from "../knowledge";
import { accessTo, type KnowledgeOptions } from "../knowledge-tools";
import { tool, type Tool } from "../tool";
import { readUrlTool, webSearchTool } from "../tools/web";

export type Finding = { fact: string; source: string };

/** What one run has saved. The run owns it, and its tools write to it. */
export class Notebook {
  findings: Finding[] = [];
  report?: string;
}

export type ToolOptions = {
  knowledge: KnowledgeOptions;
  /** Without one, web_search searches the knowledge base. */
  braveKey?: string;
  fetch?: typeof fetch;
};

/** How the address of a document in the knowledge base starts. */
const SCHEME = "knowledge://";

/** The most sections a knowledge base search returns. */
const MAX_RESULTS = 5;

/** web_search, read_url, save_finding and write_report, in that order. */
export function researchTools(
  notebook: Notebook,
  options: ToolOptions,
): Tool[] {
  const { knowledge, braveKey, fetch } = options;
  return [
    braveKey
      ? webSearchTool({ key: braveKey, fetch })
      : knowledgeSearchTool(knowledge),
    readTool(knowledge, fetch),
    tool({
      name: "save_finding",
      access: "public",
      description:
        "Save one fact to the notebook, with its source. Call it once per fact, after you read the source with read_url. " +
        'Example: {"fact": "Standard delivery is free for orders of $150 or more.", "source": "Delivery options and costs"}.',
      input: z.object({
        fact: z
          .string()
          .trim()
          .min(1)
          .describe("One fact, in one sentence, as the source states it"),
        source: z
          .string()
          .trim()
          .min(1)
          .describe("The document's title, or the web page's URL"),
      }),
      async run(finding) {
        notebook.findings.push(finding);
        return `Saved finding ${notebook.findings.length}.`;
      },
    }),
    tool({
      name: "write_report",
      access: "public",
      description:
        "Write the final report. Call it once, last, when the saved findings answer the question. " +
        'Example: {"report": "Standard delivery costs $12 (Delivery options and costs)."}. ' +
        "A second call replaces the first report.",
      input: z.object({
        report: z
          .string()
          .trim()
          .min(1)
          .describe("The whole report in Markdown, citing its sources"),
      }),
      async run({ report }) {
        notebook.report = report;
        return "The report is saved. The work is done.";
      },
    }),
  ];
}

/** web_search without a Brave key: the knowledge base, by section. */
function knowledgeSearchTool({
  db,
  embedder,
  sections = SECTIONS,
}: KnowledgeOptions): Tool {
  return tool({
    name: "web_search",
    access: accessTo(sections),
    description:
      "Search the company's documents. Call it first for any question, and again with other words if the results miss. " +
      'Example: {"query": "refund approval limit"}. Returns the best sections, best first, each with its document\'s title, ' +
      "address and heading; call read_url on an address to read the document.",
    input: z.object({
      query: z
        .string()
        .trim()
        .min(1)
        .max(400)
        .describe("What to search for, in a few words"),
    }),
    async run({ query }) {
      const { matches } = await find(db, query, {
        embedder,
        sections,
        limit: MAX_RESULTS,
      });
      if (matches.length === 0) {
        return `Nothing matches "${query}". Try other words.`;
      }
      return matches
        .map(
          ({ title, path, heading }, i) =>
            `${i + 1}. ${title}\n${SCHEME}${path}\nSection: ${heading}`,
        )
        .join("\n\n");
    },
  });
}

/** read_url for both kinds of address. */
function readTool(
  { sections = SECTIONS }: KnowledgeOptions,
  fetch: ToolOptions["fetch"],
): Tool {
  // Its guard refuses private addresses.
  const web = readUrlTool({ fetch });
  return tool({
    name: "read_url",
    access: accessTo(sections),
    description:
      "Read a document or a public web page. Call it on an address that web_search returned, before you rely on it. " +
      `Examples: {"url": "${SCHEME}policies/refunds"}, {"url": "https://nextjs.org/blog"}. ` +
      "A company document comes back whole, with its title as the heading: cite that title. " +
      "A web page comes back as up to 8,000 characters of plain text.",
    input: z.object({
      url: z
        .string()
        .trim()
        .min(1)
        .describe(`A ${SCHEME} address, or a full http or https URL`),
    }),
    async run({ url }) {
      if (!url.toLowerCase().startsWith(SCHEME)) return web.run({ url });
      // Forgive a heading or a slash after the document's path.
      const path = url
        .slice(SCHEME.length)
        .replace(/#.*$/, "")
        .replace(/\/+$/, "");
      // A document outside the allowed sections fails like one that isn't there.
      const document = sections.some((name) => path.startsWith(`${name}/`))
        ? await getDocument(path)
        : undefined;
      if (!document) {
        throw new Error(
          `There is no document at "${url}". Use an address that web_search returned.`,
        );
      }
      return `# ${document.title}\n\n${document.body}`;
    },
  });
}
