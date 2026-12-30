import "server-only";

import { mkdir } from "node:fs/promises";

import { PGlite } from "@electric-sql/pglite";
import { vector } from "@electric-sql/pglite-pgvector";
import postgres from "postgres";

import { config } from "@/lib/config";
import {
  applySchema,
  checkSession,
  prepareEmbedded,
  sessionOptions,
} from "@/lib/tenancy";

// One query function over two databases: postgres.js for a postgres:// URL
// (your machine, Neon in production), and PGlite, Postgres compiled to
// WebAssembly, otherwise: in memory for memory:// (tests), or in .data/pg when
// DATABASE_URL is unset. Both speak the same SQL. Every query runs as the role
// workbot_app for this deployment's customer, so row security applies to it.

type Row = Record<string, unknown>;

interface Database {
  query(text: string, params: unknown[]): Promise<Row[]>;
}

// The connection hangs off globalThis so every route in one server process
// shares it, and dev-server reloads don't open a new one each time.
const store = globalThis as typeof globalThis & {
  __workbotDb?: Promise<Database>;
};

/** Runs one SQL statement with $1, $2… parameters and returns its rows. */
export async function query<T extends Row = Row>(
  text: string,
  params: unknown[] = [],
): Promise<T[]> {
  store.__workbotDb ??= open(config.databaseUrl).catch((error: unknown) => {
    // Don't keep a failed connection: the next query tries again.
    store.__workbotDb = undefined;
    throw error;
  });
  const db = await store.__workbotDb;
  return (await db.query(text, params)) as T[];
}

async function open(url: string | undefined): Promise<Database> {
  if (url && !url.startsWith("memory://")) return openPostgres(url);
  return openPglite(url ? "memory://" : ".data/pg");
}

async function openPostgres(url: string): Promise<Database> {
  type Params = postgres.ParameterOrJSON<never>[] | undefined;
  const tenant = config.customer;
  // The owner runs the schema on a connection of its own.
  const owner = postgres(url, { max: 1, onnotice: () => {} });
  // Serverless instances can start at the same moment; the advisory lock
  // makes them run the schema one at a time.
  try {
    await owner.begin(async (tx) => {
      await tx.unsafe("select pg_advisory_xact_lock(4242)");
      await applySchema(
        (text, params) => tx.unsafe(text, params as Params),
        tenant,
      );
    });
  } finally {
    // A failure to close must not hide why the setup failed.
    await owner.end().catch(() => {});
  }

  const sql = postgres(url, {
    connection: { options: sessionOptions(tenant) },
    onnotice: () => {},
    // Close idle connections, so a serverless database such as Neon can
    // pause when nobody uses the app instead of staying awake (and billed).
    idle_timeout: 20,
  });
  const run = (text: string, params?: unknown[]) =>
    sql.unsafe(text, params as Params);
  try {
    await checkSession(run, tenant);
  } catch (error) {
    // The next query opens a new client.
    await sql.end().catch(() => {});
    throw error;
  }
  return { query: run };
}

async function openPglite(dataDir: string): Promise<Database> {
  // PGlite creates its own folder, but not the .data around it.
  if (dataDir === ".data/pg") await mkdir(".data", { recursive: true });
  const pg = new PGlite(dataDir, { extensions: { vector } });
  const run = async (text: string, params?: unknown[]) =>
    (await pg.query<Row>(text, params)).rows;
  await prepareEmbedded(run, config.customer);
  return { query: run };
}
