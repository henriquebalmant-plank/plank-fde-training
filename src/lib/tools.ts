// The tool registry: what the model may call, with a description and an input
// schema beside the code that runs it. It imports neither `server-only` nor
// `@/lib/config`, because the terminal chat (cli/chat.ts) loads it outside
// Next.js; its dependencies come in through the two tool sets' options.
import type { CacheOptions } from "./cache";
import {
  githubConnect,
  githubEnabled,
  githubTools,
  type GitHub,
} from "./github";
import {
  customerSections,
  knowledgeTools,
  type KnowledgeOptions,
} from "./knowledge-tools";
import { InvalidInputError, type Tool } from "./tool";
import { calculator } from "./tools/calculator";
import { findContactTool } from "./tools/contacts";
import { saveNoteTool } from "./tools/notes";
import { readUrlTool, webSearchTool } from "./tools/web";

/** The Day 5 query shape. */
export type Query = <
  T extends Record<string, unknown> = Record<string, unknown>,
>(
  text: string,
  params?: unknown[],
) => Promise<T[]>;

/** Whose pages read_url keeps. Without it, read_url fetches every time. */
export type PageCache = Omit<CacheOptions, "db">;

/**
 * `db` is for the knowledge base's index, save_note, find_contact and the
 * ticket tools.
 */
export type EmployeeOptions = Omit<KnowledgeOptions, "sections"> & {
  /** web_search is registered only when this is set. */
  braveKey?: string;
  /** The ticket tools are registered only when both values are set. */
  github?: Partial<GitHub>;
  cache?: PageCache;
  /** For tests. */
  fetch?: typeof fetch;
};

/**
 * For staff (the terminal): the whole knowledge base, calculator, read_url,
 * save_note, find_contact, web_search when braveKey is set, and the ticket tools
 * when github is.
 */
export function employeeTools(options: EmployeeOptions): Tool[] {
  const { braveKey, github = {}, fetch, db, embedder, cache } = options;
  return [
    // First: listed after the knowledge tools, Haiku often skips it.
    calculator,
    ...knowledgeTools({ db, embedder }),
    // read_url always uses its own guarded connection, never options.fetch:
    // a plain fetch would skip the DNS-rebinding check.
    readUrlTool({ cache: cache && { ...cache, db } }),
    saveNoteTool(db),
    findContactTool(db),
    ...(braveKey ? [webSearchTool({ key: braveKey, fetch })] : []),
    ...(githubEnabled(github)
      ? githubTools({ connect: githubConnect(github), repo: github.repo, db })
      : []),
  ];
}

/**
 * For the web chat, which anyone can open: only the sections a customer may
 * read, calculator and read_url. No notes, no contacts, no web search and no
 * tickets.
 */
export function customerTools(
  options: Omit<KnowledgeOptions, "sections"> & { cache?: PageCache },
): Tool[] {
  const { db, embedder, cache } = options;
  return [
    calculator,
    ...knowledgeTools({ db, embedder, sections: customerSections }),
    readUrlTool({ cache: cache && { ...cache, db } }),
  ];
}

/**
 * Runs the named tool on the model's input. Never throws: an unknown tool,
 * input its schema rejects, or a throw from the tool comes back as a failed
 * result whose text tells the model what went wrong.
 */
export async function runTool(
  tools: Tool[],
  name: string,
  input: unknown,
): Promise<{ result: string; failed: boolean }> {
  const found = tools.find((t) => t.name === name);
  if (!found) {
    const names = tools.map((t) => t.name).join(", ") || "none";
    return {
      failed: true,
      result: `There is no tool named "${name}". Available tools: ${names}.`,
    };
  }
  try {
    return {
      failed: false,
      result: cap(await found.run(input as Record<string, unknown>)),
    };
  } catch (error) {
    if (error instanceof InvalidInputError) {
      return { failed: true, result: cap(error.message) };
    }
    const message = error instanceof Error ? error.message : String(error);
    return { failed: true, result: cap(`${name} failed: ${message}`) };
  }
}

/** The longest tool result sent back: a read_url page plus its wrapper fits. */
export const MAX_RESULT_CHARS = 10_000;

function cap(text: string): string {
  if (text.length <= MAX_RESULT_CHARS) return text;
  // Don't end on half of a surrogate pair.
  const cut = text.slice(0, MAX_RESULT_CHARS).replace(/[\ud800-\udbff]$/, "");
  return `${cut}\n[cut at ${MAX_RESULT_CHARS} characters]`;
}
