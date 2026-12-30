import type { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, describe, expect, test } from "vitest";

import { cached } from "./cache";
import { emptyDatabase, queryOf } from "./fixtures/database";
import { seedPrompt, versions } from "./prompts";
import { SCHEMA } from "./schema";
import {
  applySchema,
  checkSession,
  prepareEmbedded,
  sessionOptions,
} from "./tenancy";
import { listTickets, once } from "./tickets";
import type { Query } from "./tools";
import { fromLogin, upsertContact, upsertTicket, type Ticket } from "./unified";

// A second and a third database take a few seconds on a busy machine.
const TIMEOUT_MS = 30_000;

const open: PGlite[] = [];
function database(): PGlite {
  const pg = emptyDatabase();
  open.push(pg);
  return pg;
}
afterAll(async () => {
  for (const pg of open) await pg.close();
});

const as = (db: Query, tenant: string) =>
  db("select set_config('app.tenant', $1, false)", [tenant]);

const issue = (title: string): Ticket => ({
  id: "github#1",
  source: "github",
  key: "1",
  title,
  body: "",
  state: "open",
  assignee: null,
  team: null,
  labels: [],
  link: "https://example.com/1",
  updatedAt: "2026-12-30T09:00:00.000Z",
  raw: {},
  applied: [],
});

describe("two tenants in one database", () => {
  let db: Query;

  beforeAll(async () => {
    db = queryOf(database());
    // No tenant yet: the first test needs a connection that never named one.
    for (const statement of SCHEMA) await db(statement);
    await db("set role workbot_app");
  }, TIMEOUT_MS);

  /** Reads nothing and writes nothing, whatever the insert names. */
  async function expectNothing() {
    expect(await db("select * from notes")).toEqual([]);
    await expect(
      db("insert into notes (text) values ('lost')"),
    ).rejects.toThrow();
    for (const tenant of ["acme", ""]) {
      await expect(
        db("insert into notes (text, tenant) values ('lost', $1)", [tenant]),
      ).rejects.toThrow("row-level security");
    }
    expect(await db("update notes set text = 'x' returning id")).toEqual([]);
    expect(await db("delete from notes returning id")).toEqual([]);
  }

  test("no tenant reads and writes nothing", expectNothing);

  test("an empty tenant reads and writes nothing", async () => {
    await as(db, "acme");
    await db("insert into notes (text) values ('kept')");
    await as(db, "");
    await expectNothing();
    await as(db, "acme");
    expect(await db("select text from notes")).toEqual([{ text: "kept" }]);
  });

  test("each sees and changes only its own rows", async () => {
    await as(db, "acme");
    await db("insert into vendors (name, category) values ('A', 'x')");
    await as(db, "globex");
    expect(await db("select * from vendors")).toEqual([]);
    await db("insert into vendors (name, category) values ('G', 'x')");
    await db("update vendors set category = 'y'");
    expect(await db("select name, tenant from vendors")).toEqual([
      { name: "G", tenant: "globex" },
    ]);
    await db("delete from vendors");
    await as(db, "acme");
    expect(await db("select name, category from vendors")).toEqual([
      { name: "A", category: "x" },
    ]);
  });

  test("a write for another tenant is refused", async () => {
    await as(db, "acme");
    await expect(
      db("insert into notes (text, tenant) values ('x', 'globex')"),
    ).rejects.toThrow("row-level security");
    await db("insert into notes (text) values ('mine')");
    await expect(db("update notes set tenant = 'globex'")).rejects.toThrow(
      "row-level security",
    );
  });

  test("the same keys exist once for each", async () => {
    for (const tenant of ["acme", "globex"]) {
      await as(db, tenant);
      // Twice, so that each conflict target is used.
      for (let i = 0; i < 2; i++) {
        await upsertTicket(db, issue(`${tenant}'s`));
        await upsertContact(db, fromLogin("dana"));
        await seedPrompt(db, "p", `${tenant}'s`);
        await cached({ db, caller: "c" }, "k", 0, async () => tenant);
        await db(
          `insert into syncs (source, count) values ('github', 1)
           on conflict (tenant, source) do update set count = 2`,
        );
      }
      const filed = await once(
        db,
        "ticket",
        "k",
        async () => ({ number: 1, link: tenant }),
        async () => undefined,
      );
      expect(filed).toEqual({ status: "made", number: 1, link: tenant });
    }
    for (const tenant of ["acme", "globex"]) {
      await as(db, tenant);
      expect((await listTickets(db)).map(({ title }) => title)).toEqual([
        `${tenant}'s`,
      ]);
      expect((await versions(db, "p")).map(({ text }) => text)).toEqual([
        `${tenant}'s`,
      ]);
      for (const table of ["contacts", "cache", "syncs", "filings"]) {
        expect(await db(`select tenant from ${table}`)).toEqual([{ tenant }]);
      }
    }
  });

  test("every table but none of the owner's rights", async () => {
    const open = await db(
      `select relname from pg_class
       where relkind = 'r' and relnamespace = 'public'::regnamespace
         and not (relrowsecurity and relforcerowsecurity and exists (
           select from pg_policies where tablename = relname
             and policyname = 'tenant_isolation'))`,
    );
    expect(open).toEqual([]);
    const role = await db(
      `select rolsuper, rolbypassrls, rolcanlogin, (select count(*)::int
         from pg_class where relowner = pg_roles.oid) as owns
       from pg_roles where rolname = 'workbot_app'`,
    );
    expect(role).toEqual([
      { rolsuper: false, rolbypassrls: false, rolcanlogin: false, owns: 0 },
    ]);
    await expect(db("drop policy tenant_isolation on notes")).rejects.toThrow(
      "must be owner",
    );
  });
});

/** Everything the schema makes, to compare two runs. xmin is a row's version. */
const catalog = (db: Query) =>
  db(
    `select 'table' as kind, relname::text as name, xmin::text as version
       from pg_class where relnamespace = 'public'::regnamespace
     union all select 'column', attrelid::regclass || '.' || attname, xmin::text
       from pg_attribute where attrelid in (
         select oid from pg_class where relnamespace = 'public'::regnamespace)
     union all select 'constraint', conname::text, xmin::text
       from pg_constraint where connamespace = 'public'::regnamespace
     union all select 'policy', polrelid::regclass::text, xmin::text
       from pg_policy
     union all select 'role', rolname::text, xmin::text from pg_authid
     order by 1, 2`,
  );

test(
  "an old database's rows get the tenant, and a second run changes nothing",
  async () => {
    const db = queryOf(database());
    const split = SCHEMA.findIndex((sql) =>
      sql.includes("rename column tenant to caller"),
    );
    for (const sql of SCHEMA.slice(0, split)) await db(sql);
    await db(`insert into notes (text) values ('old')`);
    await db(
      `insert into traces (tenant, name, model, input, output, cached, dollars, ok)
       values ('terminal', 'chat', 'm', 1, 1, 0, 0, true)`,
    );
    await db(
      `insert into cache (tenant, key, value, fetched_at)
       values ('admin', 'k', '{}', now())`,
    );
    await db(
      `insert into cache_reads (tenant, outcome, age_seconds)
       values ('admin', 'hit', 1)`,
    );
    await db(
      `insert into tickets (id, source, key, title, body, state, link, updated_at)
       values ('github#1', 'github', '1', 'Old', '', 'open', '', '2026-12-01')`,
    );

    await applySchema(db, "acme");
    const first = await catalog(db);
    await applySchema(db, "globex");
    expect(await catalog(db)).toEqual(first);

    const tenant = "acme";
    expect(await db("select text, tenant from notes")).toEqual([
      { text: "old", tenant },
    ]);
    for (const [table, caller] of [
      ["traces", "terminal"],
      ["cache", "admin"],
      ["cache_reads", "admin"],
    ]) {
      expect(await db(`select caller, tenant from ${table}`)).toEqual([
        { caller, tenant },
      ]);
    }
    expect(await db("select title, tenant from tickets")).toEqual([
      { title: "Old", tenant },
    ]);
  },
  TIMEOUT_MS,
);

test(
  "an owner that isn't a superuser can run the schema and switch roles",
  async () => {
    const db = queryOf(database());
    // Hosted databases have the extension ready for their owner.
    await db("create extension vector");
    await db("create role plain_owner login createrole");
    await db("grant create on schema public to plain_owner");
    await db("set session authorization plain_owner");

    await prepareEmbedded(db, "acme");

    await db("insert into notes (text) values ('hi')");
    expect(await db("select tenant from notes")).toEqual([{ tenant: "acme" }]);
    // Row security holds for the owner too.
    await db("reset role");
    await as(db, "globex");
    expect(await db("select tenant from notes")).toEqual([]);
    await applySchema(db, "acme");
  },
  TIMEOUT_MS,
);

test("a session with another role or tenant is refused", async () => {
  const session = (role: string, tenant: string | null) => async () => [
    { role, tenant },
  ];
  await checkSession(session("workbot_app", "acme"), "acme");
  for (const [role, tenant] of [
    ["postgres", "acme"],
    ["workbot_app", "globex"],
    ["workbot_app", null],
  ] as const) {
    await expect(checkSession(session(role, tenant), "acme")).rejects.toThrow(
      "DATABASE_URL_UNPOOLED",
    );
  }
});

test("a tenant can't add settings of its own", () => {
  expect(sessionOptions("acme-2")).toBe(
    "-c role=workbot_app -c app.tenant=acme-2",
  );
  expect(() => sessionOptions("acme -c role=postgres")).toThrow(
    "Invalid tenant",
  );
});
