// For tests that need a database of their own, or that change its tables.
import { PGlite } from "@electric-sql/pglite";
import { vector } from "@electric-sql/pglite-pgvector";

import { APP_ROLE } from "../schema";
import { prepareEmbedded } from "../tenancy";
import type { Query } from "../tools";

/** An in-memory database with the real schema, open for one tenant. */
export async function memoryDatabase(tenant = "acme"): Promise<Query> {
  const query = queryOf(emptyDatabase());
  await prepareEmbedded(query, tenant);
  return query;
}

/** An in-memory database without tables, whose connection owns it. */
export function emptyDatabase(): PGlite {
  return new PGlite("memory://", { extensions: { vector } });
}

export function queryOf(pg: PGlite): Query {
  return async <T extends Record<string, unknown>>(
    text: string,
    params: unknown[] = [],
  ) => (await pg.query<T>(text, params)).rows;
}

/** Runs a statement as the tables' owner: the app's own role can't alter them. */
export async function asOwner(query: Query, statement: string): Promise<void> {
  await query("reset role");
  try {
    await query(statement);
  } finally {
    await query(`set role ${APP_ROLE}`);
  }
}
