// The query function for the terminal scripts: the chat (cli/chat.ts), which
// passes it to employeeTools for find and save_note, and cli/index-knowledge.ts.
// src/lib/db.ts can't load here: it imports server-only and config.ts, which
// only work inside Next.js. So this reads DATABASE_URL itself, like
// mcp/database.ts, and opens the same databases as src/lib/db.ts: postgres.js
// for a postgres:// URL, PGlite in memory for memory://, and PGlite in
// .data/pg when DATABASE_URL is unset. It runs SCHEMA on open.
//
// PGlite in .data/pg can only be open in one process at a time: with
// DATABASE_URL unset, stop `pnpm dev` before running a script.
import { mkdir } from "node:fs/promises";

import { SCHEMA } from "../src/lib/schema";
import type { Query } from "../src/lib/tools";

type Row = Record<string, unknown>;
type Connection = {
  run(text: string, params: unknown[]): Promise<Row[]>;
  close(): Promise<void>;
};

/** `close` ends the connection, so a script that is done can exit. */
export type ClosableQuery = Query & { close(): Promise<void> };

/**
 * A query function over the database at `url`, opened on its first query.
 * `url` may be a function, read at that first query.
 */
export function createQuery(
  url: string | undefined | (() => string | undefined),
): ClosableQuery {
  let db: Promise<Connection> | undefined;
  const query: Query = async <T extends Row = Row>(
    text: string,
    params: unknown[] = [],
  ) => {
    db ??= open(typeof url === "function" ? url() : url).catch(
      (error: unknown) => {
        // Don't keep a failed connection: the next query tries again.
        db = undefined;
        throw error;
      },
    );
    return (await (await db).run(text, params)) as T[];
  };
  return Object.assign(query, {
    async close() {
      const open = db;
      db = undefined;
      await (await open)?.close();
    },
  });
}

/** The scripts' query function, over DATABASE_URL read at first use. */
export const query = createQuery(() => process.env.DATABASE_URL);

async function open(url: string | undefined): Promise<Connection> {
  if (url && !url.startsWith("memory://")) return openPostgres(url);
  return openPglite(url ? "memory://" : ".data/pg");
}

// Each driver loads only when used, so a postgres:// chat never loads PGlite's
// WebAssembly.
async function openPostgres(url: string): Promise<Connection> {
  const { default: postgres } = await import("postgres");
  // One connection is enough for one person chatting; close it when idle so
  // a serverless database such as Neon can pause.
  const sql = postgres(url, { max: 1, idle_timeout: 20, onnotice: () => {} });
  // Same advisory lock as src/lib/db.ts, so this and the app never run the
  // schema at the same moment.
  await sql.begin(async (tx) => {
    await tx.unsafe("select pg_advisory_xact_lock(4242)");
    for (const statement of SCHEMA) await tx.unsafe(statement);
  });
  return {
    run: (text, params) =>
      sql.unsafe(text, params as Parameters<typeof sql.unsafe>[1]),
    close: () => sql.end(),
  };
}

async function openPglite(dataDir: string): Promise<Connection> {
  const { PGlite } = await import("@electric-sql/pglite");
  const { vector } = await import("@electric-sql/pglite-pgvector");
  // PGlite creates its own folder, but not the .data around it.
  if (dataDir === ".data/pg") await mkdir(".data", { recursive: true });
  const pg = new PGlite(dataDir, { extensions: { vector } });
  for (const statement of SCHEMA) await pg.query(statement);
  return {
    run: async (text, params) => (await pg.query<Row>(text, params)).rows,
    close: () => pg.close(),
  };
}
