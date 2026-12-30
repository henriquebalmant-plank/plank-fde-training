import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { PGlite } from "@electric-sql/pglite";
import { beforeEach, describe, expect, test } from "vitest";

import { TABLES } from "@/generated/tables";
import { query } from "@/lib/db";
import { createRequest } from "@/lib/requests";

import { databaseServer, MAX_ROWS, type Query } from "./database";

// Every tool, called in process through a real MCP client, against the
// in-memory database (DATABASE_URL=memory:// in vitest).

async function connect(run: Query = query) {
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await databaseServer(run).connect(serverSide);
  const client = new Client({ name: "test", version: "1.0.0" });
  await client.connect(clientSide);
  return client;
}

async function call(client: Client, name: string, args = {}) {
  const result = await client.callTool({ name, arguments: args });
  const [content] = result.content as { type: string; text: string }[];
  return { isError: result.isError === true, text: content.text };
}

const json = (text: string) => JSON.parse(text) as Record<string, unknown>;

beforeEach(async () => {
  await query("delete from requests");
  const created = await createRequest({
    title: "New laptop",
    details: "My laptop no longer charges.",
    team: "operations",
  });
  if (!created.success) throw new Error("createRequest failed");
});

describe("database MCP server", () => {
  test("lists its 3 tools and the db://tables resource", async () => {
    const client = await connect();

    const { tools } = await client.listTools();
    expect(tools.map((tool) => tool.name).sort()).toEqual([
      "describe-table",
      "query",
      "schema",
    ]);
    const { resources } = await client.listResources();
    expect(resources.map((resource) => resource.uri)).toEqual(["db://tables"]);
  });

  test("query runs SQL and returns the rows", async () => {
    const client = await connect();

    const result = await call(client, "query", {
      sql: "select team, count(*)::int as count from requests group by team",
    });

    expect(result.isError).toBe(false);
    expect(json(result.text)).toEqual({
      rowCount: 1,
      truncated: false,
      rows: [{ team: "operations", count: 1 }],
    });
  });

  test(`query returns at most ${MAX_ROWS} rows and says it truncated`, async () => {
    const client = await connect();

    const result = json(
      (
        await call(client, "query", {
          sql: "select generate_series(1, 150) as n",
        })
      ).text,
    );

    expect(result.rowCount).toBe(150);
    expect(result.truncated).toBe(true);
    expect(result.rows).toHaveLength(MAX_ROWS);
  });

  test("query reports a SQL error as a tool error", async () => {
    const client = await connect();

    const result = await call(client, "query", { sql: "select * from nope" });

    expect(result.isError).toBe(true);
    expect(result.text).toMatch(/nope/);
  });

  test("schema lists the requests table with its columns and primary key", async () => {
    const client = await connect();

    const schema = json((await call(client, "schema")).text) as Record<
      string,
      { columns: { column: string }[]; keys: { kind: string }[] }
    >;

    expect(schema.requests.columns.map((column) => column.column)).toEqual(
      expect.arrayContaining(["id", "title", "team", "status", "created_at"]),
    );
    expect(schema.requests.keys.map((key) => key.kind)).toContain(
      "primary key",
    );
  });

  test("describe-table shows columns, row count and sample rows", async () => {
    const client = await connect();

    const result = json(
      (await call(client, "describe-table", { table: "requests" })).text,
    );

    expect(result.table).toBe("requests");
    expect(result.rowCount).toBe(1);
    expect(result.sampleRows).toEqual([
      expect.objectContaining({ title: "New laptop" }),
    ]);
  });

  test("describe-table refuses a name that isn't a table", async () => {
    const client = await connect();

    const result = await call(client, "describe-table", {
      table: 'requests"; drop table requests; --',
    });

    expect(result.isError).toBe(true);
    expect(result.text).toMatch(/No table named/);
  });

  test("describe-table shows a file's size, not its bytes", async () => {
    await query("delete from inbox");
    await query(
      "insert into inbox (name, media_type, bytes) values ($1, $2, $3)",
      ["scan.pdf", "application/pdf", new Uint8Array(1000).fill(255)],
    );
    const client = await connect();

    const result = await call(client, "describe-table", { table: "inbox" });

    expect(result.isError).toBe(false);
    expect(result.text).toContain("<1000 bytes>");
    expect(result.text.length).toBeLessThan(5000);
  });

  // postgres.js returns bytea as a Buffer, which has its own toJSON.
  test("query shows the size of a Buffer too", async () => {
    const client = await connect(async () => [{ bytes: Buffer.alloc(1000) }]);

    const result = json(
      (await call(client, "query", { sql: "select bytes from inbox" })).text,
    );

    expect(result.rows).toEqual([{ bytes: "<1000 bytes>" }]);
  });

  test("query shortens a long value and says how long it was", async () => {
    const client = await connect();

    const result = json(
      (await call(client, "query", { sql: "select repeat('x', 50000) as t" }))
        .text,
    );

    const [{ t }] = result.rows as { t: string }[];
    expect(t.length).toBeLessThan(2500);
    expect(t).toContain("50000");
  });

  test("query leaves ordinary values whole", async () => {
    // The longest details a request can have, so the limit itself isn't cut.
    const details = "d".repeat(2000);
    await query("update requests set details = $1", [details]);
    const client = await connect();

    const result = json(
      (await call(client, "query", { sql: "select * from requests" })).text,
    );

    expect(result.rows).toEqual([
      expect.objectContaining({ title: "New laptop", details }),
    ]);
  });

  test("the db://tables resource lists the tables", async () => {
    const client = await connect();

    const { contents } = await client.readResource({ uri: "db://tables" });

    const [content] = contents;
    if (!("text" in content)) throw new Error("expected a text resource");
    // The entities' tables come from their descriptions, so none is named here.
    const generated = TABLES.map(
      (statement) => /not exists (\w+)/.exec(statement)?.[1],
    );
    const written = [
      "cache",
      "cache_reads",
      "chunks",
      "contacts",
      "documents",
      "filings",
      "inbox",
      "keys",
      "memories",
      "notes",
      "notifications",
      "prompts",
      "recordings",
      "reports",
      "requests",
      "sessions",
      "sync_log",
      "syncs",
      "tickets",
      "traces",
      "users",
    ];
    expect(JSON.parse(content.text)).toEqual([...written, ...generated].sort());
  });

  test("a read-only connection refuses writes, as mcp/database.ts sets up", async () => {
    // Same setting the entry point puts on its Postgres connection.
    const pg = new PGlite("memory://");
    await pg.exec("create table notes (body text)");
    await pg.exec("set default_transaction_read_only = on");
    const client = await connect(
      async (text, params) =>
        (await pg.query<Record<string, unknown>>(text, params)).rows,
    );

    const result = await call(client, "query", {
      sql: "insert into notes values ('hi')",
    });

    expect(result.isError).toBe(true);
    expect(result.text).toMatch(/read-only transaction/);
  });
});
