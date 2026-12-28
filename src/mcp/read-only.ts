import type { Query } from "./database";

// Runs every query in a read-only transaction of its own, so Postgres refuses a
// write whatever an earlier query changed on the connection.
//
// It takes postgres.js's sql.begin as a parameter, so tests can pass PGlite.

/** How long one query may hold the server's only connection. */
const STATEMENT_TIMEOUT_MS = 10_000;

type Row = Record<string, unknown>;

interface Transaction {
  unsafe(
    text: string,
    // never[], so a driver with a narrower parameter type, such as postgres.js,
    // fits without a cast here or in mcp/database.ts.
    params: never[],
    options: { simple: boolean },
  ): PromiseLike<Row[]>;
}

export type Begin = (
  mode: string,
  body: (tx: Transaction) => Promise<Row[]>,
) => Promise<unknown>;

export function readOnlyQuery(begin: Begin): Query {
  return async (text, params = []) =>
    (await begin("read only", async (tx) => {
      // The extended protocol takes one statement per call, so a query can't
      // carry a second one that runs outside these limits.
      const options = { simple: false };
      // A select, not `set local`: it takes the transaction's snapshot, after
      // which Postgres refuses `set transaction read write`.
      await tx.unsafe(
        "select set_config('statement_timeout', $1, true)",
        [String(STATEMENT_TIMEOUT_MS)] as never[],
        options,
      );
      return tx.unsafe(text, params as never[], options);
    })) as Row[];
}
