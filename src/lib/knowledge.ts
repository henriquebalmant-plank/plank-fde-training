// The knowledge base: Markdown files in content/<folder>/<section>/<slug>.md,
// where the customer's file names the folder.
// It imports neither `server-only` nor `next/*`, and uses relative imports, so
// the terminal scripts (cli/) can load it as plain Node.
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { runInNewContext } from "node:vm";

import matter from "gray-matter";
import { z } from "zod";

import { customer } from "./customer";
import type { Embedder } from "./embeddings";
import { SECTIONS, type Section } from "./sections";
import { TEAMS } from "./teams";
import type { Query } from "./tools";

export { SECTIONS, type Section };

export type KnowledgeDocument = {
  /** "policies/refunds": section and slug, without .md. */
  path: string;
  section: Section;
  slug: string;
  title: string;
  /** One of TEAMS in teams.ts. */
  owner: string;
  /** YYYY-MM-DD. */
  updated: string;
  /** One sentence; policies only. */
  summary?: string;
  /** Markdown, without the front matter. */
  body: string;
};

const ROOT = path.join(process.cwd(), "content", customer.knowledge);

/** Lowercase words joined by single hyphens: `remote-work`, never `../x`. */
const SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

const FrontMatterSchema = z.object({
  title: z.string().trim().min(1),
  owner: z.enum(TEAMS),
  // YAML reads an unquoted 2026-10-14 as a Date; accept that or the string.
  updated: z.preprocess(
    (value) =>
      value instanceof Date && !Number.isNaN(value.getTime())
        ? value.toISOString().slice(0, 10)
        : value,
    z.iso.date("Use a YYYY-MM-DD date."),
  ),
});

const PolicyFrontMatterSchema = FrontMatterSchema.extend({
  summary: z.string().trim().min(1),
});

/** Every document in `sections` (all by default), sorted by path. */
export async function listDocuments(
  sections: readonly Section[] = SECTIONS,
): Promise<KnowledgeDocument[]> {
  const documents = await Promise.all(
    [...new Set(sections)].map(async (section) => {
      const slugs = (await filesIn(section))
        .filter((file) => file.endsWith(".md"))
        .map((file) => file.slice(0, -".md".length))
        .filter((slug) => SLUG_PATTERN.test(slug));
      return Promise.all(slugs.map((slug) => read(section, slug)));
    }),
  );
  return documents
    .flat()
    .filter((document) => document !== undefined)
    .sort((a, b) => (a.path < b.path ? -1 : 1));
}

/**
 * One document, or undefined when there is none at `path`. The path is checked
 * before any file is read, so input like `policies/../../package` never
 * reaches the filesystem.
 */
export async function getDocument(
  path: string,
): Promise<KnowledgeDocument | undefined> {
  const [name, slug, ...rest] = path.split("/");
  const section = SECTIONS.find((known) => known === name);
  if (!section || !slug || rest.length > 0 || !SLUG_PATTERN.test(slug)) {
    return undefined;
  }
  return read(section, slug);
}

/** A section's file names; none when it has no folder yet. */
async function filesIn(section: Section): Promise<string[]> {
  try {
    return await readdir(path.join(ROOT, section));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw error;
  }
}

/** Reads one file. The caller has checked the slug. */
async function read(
  section: Section,
  slug: string,
): Promise<KnowledgeDocument | undefined> {
  let source: string;
  try {
    source = await readFile(path.join(ROOT, section, `${slug}.md`), "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw error;
  }
  return parseDocument(section, slug, source);
}

/** Parses one file's text; throws a readable error on bad front matter. */
export function parseDocument(
  section: Section,
  slug: string,
  source: string,
): KnowledgeDocument {
  const file = `content/${customer.knowledge}/${section}/${slug}.md`;
  // YAML only: gray-matter would otherwise run `---js` front matter as code.
  const refuse = () => {
    throw new Error(`${file}: only YAML front matter is allowed`);
  };
  const { data, content } = matter(source, {
    language: "yaml",
    engines: { js: refuse, javascript: refuse },
  });
  const schema =
    section === "policies" ? PolicyFrontMatterSchema : FrontMatterSchema;
  const result = schema.safeParse(data);
  if (!result.success) {
    const problems = result.error.issues
      .map(
        (issue) =>
          `${issue.path.join(".") || "front matter"}: ${issue.message}`,
      )
      .join("; ");
    throw new Error(`Invalid front matter in ${file}: ${problems}`);
  }
  return {
    path: `${section}/${slug}`,
    section,
    slug,
    ...result.data,
    body: content.trim(),
  };
}

/** One section of a document: what the index stores and search returns. */
export type Chunk = {
  path: string;
  title: string;
  heading: string;
  text: string;
};

type Line = { heading: string; line: string; isHeading: boolean };

/**
 * The body's lines, each with the "##" heading it sits under. Lines before the
 * first "##" sit under the title. A "##" inside a code block is not a heading.
 */
function linesOf(document: KnowledgeDocument): Line[] {
  let heading = document.title;
  let fence: string | undefined;
  return document.body.split(/\r?\n/).map((line) => {
    const mark = /^ {0,3}(```|~~~)/.exec(line)?.[1];
    if (mark && fence === undefined) fence = mark;
    else if (mark && mark === fence) fence = undefined;

    const found = fence ? undefined : /^##\s+(.*\S)/.exec(line)?.[1];
    if (found) heading = found;
    return { heading, line, isHeading: found !== undefined };
  });
}

/**
 * One chunk per "##" heading, in order. Text before the first one becomes a
 * chunk whose heading is the title. A repeated heading adds to its first chunk,
 * because `path#heading` names a single section.
 */
export function chunksOf(document: KnowledgeDocument): Chunk[] {
  const sections = new Map<string, string[]>();
  for (const { heading, line, isHeading } of linesOf(document)) {
    const lines = sections.get(heading) ?? [];
    sections.set(heading, lines);
    if (!isHeading) lines.push(line);
  }
  const { path, title } = document;
  return [...sections]
    .map(([heading, lines]) => ({
      path,
      title,
      heading,
      text: lines.join("\n").trim(),
    }))
    .filter(({ heading, text }) => text !== "" || heading !== title);
}

/**
 * Brings the `chunks` table in line with the files: replaces what changed and
 * removes sections and documents that no longer exist. With an embedder, each
 * chunk also gets its embedding; without one, a chunk whose text changed loses
 * its old embedding, which no longer describes it.
 */
export async function indexKnowledge(
  db: Query,
  embedder?: Embedder,
): Promise<{ documents: number; chunks: number }> {
  return buildIndex(db, async (texts) => embedder?.embed(texts, "document"));
}

/** `indexKnowledge`, with no embeddings stored when `embed` gives none. */
async function buildIndex(
  db: Query,
  embed: (texts: string[]) => Promise<number[][] | undefined>,
): Promise<{ documents: number; chunks: number }> {
  const documents = await listDocuments();
  const chunks = documents.flatMap((document) =>
    chunksOf(document).map((chunk, position) => ({
      ...chunk,
      section: document.section,
      position,
    })),
  );
  const embeddings = await embed(
    chunks.map(({ title, heading, text }) => `${title}\n${heading}\n\n${text}`),
  );
  const rows = chunks.map((chunk, i) => ({
    ...chunk,
    embedding: embeddings ? JSON.stringify(embeddings[i]) : null,
  }));

  // One statement, so a search at the same moment sees the old index or the new
  // one, never half of it. `on conflict` also lets two first builds overlap.
  // $1::text::jsonb: postgres.js would encode a jsonb parameter a second time.
  await db(
    `with incoming as (
       select * from jsonb_to_recordset($1::text::jsonb) as row(
         path text, section text, heading text, title text,
         position int, text text, embedding text
       )
     ), removed as (
       delete from chunks where not exists (
         select from incoming
         where incoming.path = chunks.path and incoming.heading = chunks.heading
       )
     )
     insert into chunks
       (path, section, heading, title, position, text, embedding)
     select path, section, heading, title, position, text, embedding::vector
     from incoming
     order by path, position
     on conflict (tenant, path, heading) do update set
       section = excluded.section,
       title = excluded.title,
       position = excluded.position,
       text = excluded.text,
       embedding = coalesce(
         excluded.embedding,
         case
           when chunks.title = excluded.title and chunks.text = excluded.text
           then chunks.embedding
         end
       )`,
    [JSON.stringify(rows)],
  );
  return { documents: documents.length, chunks: chunks.length };
}

/** A chunk that matches a search. A higher score is better in both modes. */
export type Match = Chunk & { score: number };

/** How `find` ranked: by embeddings, or by the words of the question. */
export type SearchMode = "meaning" | "words";

/**
 * The chunks that best match `query`, best first. It ranks by meaning when
 * there is an embedder and every chunk carries an embedding, and by words
 * otherwise. The first search on an empty index builds it. When the embedder
 * fails, it warns and ranks by words. A failed first build stores no
 * embeddings, and searches don't retry it, so the index ranks by words until
 * `indexKnowledge` runs with a working embedder.
 */
export async function find(
  db: Query,
  query: string,
  options: {
    embedder?: Embedder;
    sections?: readonly Section[];
    limit?: number;
  } = {},
): Promise<{ mode: SearchMode; matches: Match[] }> {
  const { embedder, sections = SECTIONS, limit = 10 } = options;
  // Postgres refuses a NUL character in text.
  const question = query.replaceAll("\0", " ").trim();

  let mode = await searchMode(db, embedder);
  if (mode === undefined) {
    // Unset once it fails, so this search doesn't call it, or warn, again.
    let usable = embedder;
    await buildIndex(db, async (texts) => {
      const embeddings = usable && (await tryEmbed(usable, texts, "document"));
      if (!embeddings) usable = undefined;
      return embeddings;
    });
    mode = (await searchMode(db, usable)) ?? "words";
  }
  if (question === "") return { mode, matches: [] };

  const allowed = JSON.stringify(sections);
  if (mode === "meaning" && embedder) {
    const embeddings = await tryEmbed(embedder, [question], "query");
    if (embeddings) {
      const matches = await db<Match>(
        `select path, title, heading, text,
           1 - (embedding <=> $1::text::vector) as score
         from chunks
         where section in (select jsonb_array_elements_text($2::text::jsonb))
         order by score desc, path, position
         limit $3`,
        [JSON.stringify(embeddings[0]), allowed, limit],
      );
      return { mode, matches };
    }
    mode = "words";
  }

  // The question is parsed into lexemes first, and only those, quoted, go into
  // the tsquery, so its operators (& | ! :*) are never read as syntax. A
  // question of stop words has no lexemes, so the tsquery is null and nothing
  // matches. The whole part of the score counts the distinct words that match;
  // ts_rank, scaled to below 1 (32), orders chunks with the same count.
  const matches = await db<Match>(
    `with question as (
       select array_agg(lexeme) as lexemes,
         string_agg(
           '''' || replace(replace(lexeme, '\\', '\\\\'), '''', '''''') || '''',
           ' | '
         )::tsquery as any_word
       from unnest(tsvector_to_array(to_tsvector('english', $1::text))) as lexeme
     )
     select path, title, heading, text,
       (
         select count(*) from unnest(tsvector_to_array(words)) as word
         where word = any(lexemes)
       )::float8 + ts_rank(words, any_word, 32)::float8 as score
     from chunks, question
     where words @@ any_word
       and section in (select jsonb_array_elements_text($2::text::jsonb))
     order by score desc, path, position
     limit $3`,
    [question, allowed, limit],
  );
  return { mode, matches };
}

/**
 * How long a search waits for the question's embedding. The embedder's own
 * limit suits a batch of documents, and two searches of that would use all of
 * a chat request's time.
 */
const QUERY_EMBED_TIMEOUT_MS = 5_000;

/**
 * The embeddings, or undefined and a warning when the embedder fails or, for a
 * question, takes too long.
 */
async function tryEmbed(
  embedder: Embedder,
  texts: string[],
  kind: "document" | "query",
): Promise<number[][] | undefined> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const embedding = embedder.embed(texts, kind);
    if (kind === "document") return await embedding;
    const late = new Promise<never>((_, reject) => {
      const seconds = QUERY_EMBED_TIMEOUT_MS / 1_000;
      timer = setTimeout(
        () => reject(new Error(`No embedding within ${seconds} seconds.`)),
        QUERY_EMBED_TIMEOUT_MS,
      );
    });
    return await Promise.race([embedding, late]);
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    // Documents are embedded only by a first build, which keeps none on failure.
    const until =
      kind === "document" ? " until `pnpm knowledge:index` runs" : "";
    console.warn(`Searching by words${until}: ${reason}`);
    return undefined;
  } finally {
    clearTimeout(timer);
  }
}

/** The mode the index allows, or undefined when it is empty. */
async function searchMode(
  db: Query,
  embedder: Embedder | undefined,
): Promise<SearchMode | undefined> {
  const [{ chunks, embedded }] = await db<{ chunks: number; embedded: number }>(
    `select count(*)::int as chunks, count(embedding)::int as embedded
     from chunks`,
  );
  if (chunks === 0) return undefined;
  // Some without an embedding would never be found by meaning.
  return embedder && embedded === chunks ? "meaning" : "words";
}

/** A line of a document that matches a pattern. */
export type GrepLine = { path: string; heading: string; line: string };

const MAX_PATTERN = 200;
const GREP_TIMEOUT_MS = 500;

/**
 * The lines that match a regular expression, ignoring case, in one document or
 * in every document of `sections`. Throws a readable error on an invalid
 * pattern or one that takes too long.
 */
export async function grep(
  pattern: string,
  options: { path?: string; sections?: readonly Section[] } = {},
): Promise<GrepLine[]> {
  if (pattern === "" || pattern.length > MAX_PATTERN) {
    throw new Error(`Use a pattern of 1 to ${MAX_PATTERN} characters.`);
  }
  // Throws "Invalid regular expression: …" here, before any file is read.
  new RegExp(pattern, "i");

  const lines = (await listDocuments(options.sections))
    .filter(({ path }) => options.path === undefined || path === options.path)
    .flatMap((document) =>
      linesOf(document)
        .filter(({ line }) => line.trim() !== "")
        .map(({ heading, line }) => ({ path: document.path, heading, line })),
    );
  const matches = matchLines(
    pattern,
    lines.map(({ line }) => line),
  );
  return lines.filter((_, i) => matches[i]);
}

/**
 * Whether each line matches. The pattern comes from a public chat, and one like
 * (a+)+$ can run for years, so it runs in node:vm, whose timeout stops a regular
 * expression midway. The pattern is data there; the code is fixed.
 */
function matchLines(pattern: string, lines: string[]): boolean[] {
  try {
    return runInNewContext(
      `const regex = new RegExp(pattern, "i");
       lines.map((line) => regex.test(line));`,
      { pattern, lines },
      { timeout: GREP_TIMEOUT_MS },
    ) as boolean[];
  } catch (error) {
    if (
      (error as NodeJS.ErrnoException).code === "ERR_SCRIPT_EXECUTION_TIMEOUT"
    ) {
      throw new Error("The pattern takes too long. Use a simpler one.");
    }
    throw error;
  }
}
