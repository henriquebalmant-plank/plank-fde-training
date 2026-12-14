// The query function for the terminal chat (cli/chat.ts), which passes it to
// createTools for save_note. src/lib/db.ts can't load here: it imports
// server-only and config.ts, which only work inside Next.js. So this reads
// DATABASE_URL itself, like mcp/database.ts, and opens the same databases as
// src/lib/db.ts: postgres.js for a postgres:// URL, PGlite in memory for
// memory://, and PGlite in .data/pg when DATABASE_URL is unset. It runs
// SCHEMA on open.
//
// PGlite in .data/pg can only be open in one process at a time: with
// DATABASE_URL unset, stop `pnpm dev` before `pnpm chat`.
import { PGlite } from "@electric-sql/pglite";
import postgres from "postgres";

import { SCHEMA } from "../src/lib/schema";
import type { Query } from "../src/lib/tools";

type Row = Record<string, unknown>;
type RawQuery = (text: string, params: unknown[]) => Promise<Row[]>;

/** A query function over the database at `url`, opened on its first query. */
export function createQuery(url: string | undefined): Query {
  let db: Promise<RawQuery> | undefined;
  return async <T extends Row = Row>(text: string, params: unknown[] = []) => {
    db ??= open(url).catch((error: unknown) => {
      // Don't keep a failed connection: the next query tries again.
      db = undefined;
      throw error;
    });
    return (await (
      await db
    )(text, params)) as T[];
  };
}

/** The terminal chat's query function, over DATABASE_URL. */
export const query: Query = createQuery(process.env.DATABASE_URL);

async function open(url: string | undefined): Promise<RawQuery> {
  if (url && !url.startsWith("memory://")) return openPostgres(url);
  return openPglite(url ? "memory://" : ".data/pg");
}

async function openPostgres(url: string): Promise<RawQuery> {
  // One connection is enough for one person chatting; close it when idle so
  // a serverless database such as Neon can pause.
  const sql = postgres(url, { max: 1, idle_timeout: 20, onnotice: () => {} });
  // Same advisory lock as src/lib/db.ts, so this and the app never run the
  // schema at the same moment.
  await sql.begin(async (tx) => {
    await tx.unsafe("select pg_advisory_xact_lock(4242)");
    for (const statement of SCHEMA) await tx.unsafe(statement);
  });
  return (text, params) =>
    sql.unsafe(text, params as postgres.ParameterOrJSON<never>[]);
}

async function openPglite(dataDir: string): Promise<RawQuery> {
  const pg = new PGlite(dataDir);
  for (const statement of SCHEMA) await pg.query(statement);
  return async (text, params) => (await pg.query<Row>(text, params)).rows;
}
