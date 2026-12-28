import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";

// A read-only MCP server over WorkBot's database: 3 tools (query, schema,
// describe-table) and a resource listing the tables (db://tables).
//
// It takes the query function as a parameter, so tests pass the in-memory
// database and mcp/database.ts passes a read-only Postgres connection. Read
// only is the connection's job (default_transaction_read_only), not this
// file's: a prompt can ask for anything, the connection refuses writes.
//
// No imports from src/lib here: those load "server-only" and config.ts, which
// only work inside Next.js, and this also runs as a plain Node process.

export type Query = (
  text: string,
  params?: unknown[],
) => Promise<Record<string, unknown>[]>;

/** The most rows the query tool returns, so one answer can't flood the context. */
export const MAX_ROWS = 100;
const SAMPLE_ROWS = 5;
/** The longest string an answer keeps whole: a request's longest details. */
const MAX_CHARS = 2000;

export function databaseServer(query: Query): McpServer {
  const server = new McpServer({ name: "workbot-database", version: "1.0.0" });

  server.registerTool(
    "query",
    {
      title: "Run a read-only SQL query",
      description: `Runs one read-only SQL statement against WorkBot's Postgres database and returns up to ${MAX_ROWS} rows as JSON. Writes are refused by the connection. Use the schema tool first to see tables and columns.`,
      inputSchema: { sql: z.string().min(1).describe("One SQL statement") },
      annotations: { readOnlyHint: true },
    },
    ({ sql }) =>
      run(async () => {
        const rows = await query(sql);
        const truncated = rows.length > MAX_ROWS;
        return {
          rowCount: rows.length,
          truncated,
          rows: rows.slice(0, MAX_ROWS),
        };
      }),
  );

  server.registerTool(
    "schema",
    {
      title: "Describe the database schema",
      description:
        "Lists every table in the public schema with its columns (name, type, nullable, default) and its keys: primary keys, unique constraints and foreign keys with the table and columns they reference.",
      annotations: { readOnlyHint: true },
    },
    () =>
      run(async () => {
        const columns = await query(
          `select table_name as "table", column_name as "column",
                  data_type as "type", is_nullable = 'YES' as "nullable",
                  column_default as "default"
           from information_schema.columns
           where table_schema = 'public'
           order by table_name, ordinal_position`,
        );
        const constraints = await query(
          `select rel.relname as "table", con.conname as "name",
                  case con.contype when 'p' then 'primary key'
                    when 'u' then 'unique' when 'f' then 'foreign key' end as "kind",
                  pg_get_constraintdef(con.oid) as "definition"
           from pg_constraint con
           join pg_class rel on rel.oid = con.conrelid
           join pg_namespace ns on ns.oid = rel.relnamespace
           where ns.nspname = 'public' and con.contype in ('p', 'u', 'f')
           order by rel.relname, con.conname`,
        );
        const tables = new Map<
          string,
          { columns: unknown[]; keys: unknown[] }
        >();
        const entry = (name: unknown) => {
          const key = String(name);
          if (!tables.has(key)) tables.set(key, { columns: [], keys: [] });
          return tables.get(key)!;
        };
        for (const { table, ...column } of columns)
          entry(table).columns.push(column);
        for (const { table, ...key } of constraints)
          entry(table).keys.push(key);
        return Object.fromEntries(tables);
      }),
  );

  server.registerTool(
    "describe-table",
    {
      title: "Describe one table",
      description: `Shows one table's columns, its row count and ${SAMPLE_ROWS} sample rows.`,
      inputSchema: {
        table: z.string().min(1).describe("Table name, e.g. requests"),
      },
      annotations: { readOnlyHint: true },
    },
    ({ table }) =>
      run(async () => {
        // A table name can't be a query parameter, so check it against the
        // real table list before it goes anywhere near the SQL.
        if (!(await tableNames(query)).includes(table)) {
          throw new Error(
            `No table named "${table}". Read db://tables or call schema to see the tables.`,
          );
        }
        const quoted = `"${table}"`;
        const columns = await query(
          `select column_name as "column", data_type as "type",
                  is_nullable = 'YES' as "nullable", column_default as "default"
           from information_schema.columns
           where table_schema = 'public' and table_name = $1
           order by ordinal_position`,
          [table],
        );
        const [{ count }] = await query(
          `select count(*)::int as count from ${quoted}`,
        );
        const sample = await query(
          `select * from ${quoted} limit ${SAMPLE_ROWS}`,
        );
        return { table, rowCount: count, columns, sampleRows: sample };
      }),
  );

  server.registerResource(
    "tables",
    "db://tables",
    {
      title: "Database tables",
      description: "Every table in WorkBot's database (public schema).",
      mimeType: "application/json",
    },
    async (uri) => ({
      contents: [
        {
          uri: uri.href,
          mimeType: "application/json",
          text: toJson(await tableNames(query)),
        },
      ],
    }),
  );

  return server;
}

async function tableNames(query: Query): Promise<string[]> {
  const rows = await query(
    `select table_name as "name" from information_schema.tables
     where table_schema = 'public' order by table_name`,
  );
  return rows.map((row) => String(row.name));
}

/** Runs a tool body; an error comes back as a tool result with isError, not a crash. */
async function run(body: () => Promise<unknown>): Promise<CallToolResult> {
  try {
    return { content: [{ type: "text", text: toJson(await body()) }] };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return { isError: true, content: [{ type: "text", text: message }] };
  }
}

/**
 * JSON for an agent's context: bigint (Postgres int8), which JSON.stringify
 * rejects, becomes a string, bytes become their size, and long strings are cut.
 */
function toJson(value: unknown): string {
  return JSON.stringify(
    value,
    function (this: Record<string, unknown>, key, v: unknown) {
      // v has already been through toJSON, which turns a Buffer (postgres.js)
      // into an array of numbers; this[key] is the value before that.
      const raw = this[key];
      if (raw instanceof Uint8Array) return `<${raw.byteLength} bytes>`;
      if (typeof v === "bigint") return v.toString();
      if (typeof v === "string" && v.length > MAX_CHARS) {
        return `${v.slice(0, MAX_CHARS)}… (cut, ${v.length} characters in all)`;
      }
      return v;
    },
    2,
  );
}
