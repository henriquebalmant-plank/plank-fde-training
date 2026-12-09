// Starts the database MCP server on stdio, for Claude Code (.mcp.json):
//   node --env-file-if-exists=.env.local --import tsx mcp/database.ts
//
// This runs as its own Node process, outside Next.js, so it reads
// DATABASE_URL itself instead of through src/lib/config.ts (which only loads
// inside Next.js). stdout carries the MCP protocol: log to stderr only.

import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import postgres from "postgres";

import { databaseServer } from "../src/mcp/database";

const url = process.env.DATABASE_URL ?? "";

// The embedded database (PGlite) can only be open in one process, and the dev
// server already holds it, so this server needs a real Postgres server.
if (!/^postgres(ql)?:\/\//.test(url)) {
  console.error(
    "The database MCP server needs DATABASE_URL set to a postgres:// URL (see .env.example).",
  );
  process.exit(1);
}

// Read only is enforced here, by the connection: every transaction starts
// read-only, so Postgres itself refuses insert, update, delete and DDL.
const sql = postgres(url, {
  connection: { default_transaction_read_only: true },
  max: 1,
  idle_timeout: 20,
  onnotice: () => {},
});

const server = databaseServer((text, params = []) =>
  sql.unsafe(text, params as postgres.ParameterOrJSON<never>[]),
);

// No top-level await: this package isn't an ES module, so tsx compiles the
// file as CommonJS.
server
  .connect(new StdioServerTransport())
  .then(() => console.error("workbot-database MCP server running on stdio"))
  .catch((error: unknown) => {
    console.error(error);
    process.exit(1);
  });
