// Starts the database MCP server on stdio, for Claude Code (.mcp.json):
//   node --env-file-if-exists=.env.local --import tsx mcp/database.ts
//
// This runs as its own Node process, outside Next.js, so it reads
// DATABASE_URL_UNPOOLED and DATABASE_URL itself instead of through
// src/lib/config.ts (which only loads inside Next.js). stdout carries the MCP
// protocol: log to stderr only.

import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import postgres from "postgres";

import { customer } from "../src/lib/customer";
import { checkSession, chooseUrl, sessionOptions } from "../src/lib/tenancy";
import { databaseServer } from "../src/mcp/database";
import { readOnlyQuery } from "../src/mcp/read-only";

const url =
  chooseUrl(process.env.DATABASE_URL, process.env.DATABASE_URL_UNPOOLED) ?? "";

// The embedded database (PGlite) can only be open in one process, and the dev
// server already holds it, so this server needs a real Postgres server.
if (!/^postgres(ql)?:\/\//.test(url)) {
  console.error(
    "The database MCP server needs DATABASE_URL set to a postgres:// URL (see .env.example).",
  );
  process.exit(1);
}

// Read only is enforced by Postgres, which refuses insert, update, delete and
// DDL: every query runs in a read-only transaction of its own (readOnlyQuery).
// The connection's default is a second guard; a query can turn it off. It sees
// the rows of the customer in CUSTOMER. The app makes its role: run that first.
const sql = postgres(url, {
  connection: {
    default_transaction_read_only: true,
    options: sessionOptions(customer.id),
  },
  max: 1,
  idle_timeout: 20,
  onnotice: () => {},
});

// The arrow picks the overload of sql.begin that takes a mode.
const server = databaseServer(
  readOnlyQuery((mode, body) =>
    sql.begin(mode, async (tx) => {
      await checkSession((text) => tx.unsafe(text), customer.id);
      return body(tx);
    }),
  ),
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
