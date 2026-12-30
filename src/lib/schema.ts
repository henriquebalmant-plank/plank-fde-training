import { TABLES } from "../generated/tables";

// The database schema, run in order every time the app connects. Each
// statement must be safe to run again (`if not exists`). Never edit or remove
// a statement once it has shipped: databases that already ran it won't run
// the new version. Add a new statement at the end of BEFORE_ISOLATION instead.
const STATEMENTS: readonly string[] = [
  `create table if not exists requests (
    id uuid primary key default gen_random_uuid(),
    -- Insertion order: breaks ties when two requests share created_at.
    seq bigint generated always as identity,
    title text not null,
    details text not null,
    team text not null,
    priority text not null,
    status text not null default 'open',
    created_at timestamptz not null default now()
  )`,
  `create index if not exists requests_created_at_idx
    on requests (created_at desc, seq desc)`,
  // Notes WorkBot saves with the save_note tool (src/lib/tools/notes.ts).
  `create table if not exists notes (
    id uuid primary key default gen_random_uuid(),
    text text not null,
    created_at timestamptz not null default now()
  )`,
  // Facts the chat keeps about each visitor (src/lib/memory.ts).
  `create table if not exists memories (
    id uuid primary key default gen_random_uuid(),
    visitor text not null,
    kind text not null,
    text text not null,
    created_at timestamptz not null default now(),
    unique (visitor, text)
  )`,
  // pgvector, for chunks.embedding. The embedded database loads it from
  // @electric-sql/pglite-pgvector, and Neon has it; a Homebrew Postgres needs
  // `brew install pgvector`.
  `create extension if not exists vector`,
  // The knowledge base's search index: one row per section of a document
  // (src/lib/knowledge.ts), rebuilt with `pnpm knowledge:index`.
  `create table if not exists chunks (
    id bigint generated always as identity primary key,
    path text not null,
    section text not null,
    heading text not null,
    title text not null,
    -- The section's place in its document, from 0.
    position int not null,
    text text not null,
    -- Words in the title or the heading rank above words in the text.
    words tsvector not null generated always as (
      setweight(to_tsvector('english'::regconfig, title || ' ' || heading), 'A') ||
      to_tsvector('english'::regconfig, text)
    ) stored,
    -- 1024 is voyage-3.5's default size; null when indexed without a key.
    embedding vector(1024),
    unique (path, heading)
  )`,
  // Research reports filed on a request (src/lib/reports.ts). The identity id
  // breaks ties when two reports share created_at.
  `create table if not exists reports (
    id bigint generated always as identity primary key,
    request_id uuid not null references requests (id) on delete cascade,
    report text not null,
    findings jsonb not null,
    dollars double precision not null,
    created_at timestamptz not null default now()
  )`,
  // Recordings read frame by frame (src/lib/recordings.ts). Only the notes are
  // kept, not the video. scenes holds what each frame shows and summary
  // the timeline written from them.
  `create table if not exists recordings (
    id bigint generated always as identity primary key,
    request_id uuid not null references requests (id) on delete cascade,
    name text not null,
    seconds double precision not null,
    scenes jsonb not null,
    summary text not null,
    created_at timestamptz not null default now()
  )`,
  // Documents read into records (src/lib/documents-store.ts). Only the record
  // is kept, not the file. confidence holds the model's score for each field
  // of data, and review the names of the fields to check.
  `create table if not exists documents (
    id bigint generated always as identity primary key,
    request_id uuid not null references requests (id) on delete cascade,
    type text not null,
    name text not null,
    data jsonb not null,
    confidence jsonb not null,
    review jsonb not null,
    created_at timestamptz not null default now()
  )`,
  // Uploaded documents on their way to a request (src/lib/inbox.ts). bytes is
  // the file itself, and review the names of the fields to check. The rest is
  // filled in as the workflow goes. seq breaks ties when two documents share
  // created_at, as a batch's can.
  `create table if not exists inbox (
    id uuid primary key default gen_random_uuid(),
    seq bigint generated always as identity,
    name text not null,
    media_type text not null,
    bytes bytea not null,
    status text not null default 'received',
    kind text,
    record jsonb,
    confidence jsonb,
    review jsonb not null default '[]',
    request_id uuid references requests (id) on delete set null,
    error text,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now()
  )`,
  // The outbox: messages WorkBot would send (src/lib/notify.ts). link is a
  // path in the app.
  `create table if not exists notifications (
    id bigint generated always as identity primary key,
    recipient text not null,
    message text not null,
    link text not null,
    created_at timestamptz not null default now()
  )`,
  // One row per model call (src/lib/tracing.ts), never with its content. cached
  // is part of input, and ms is null when nobody timed the call.
  `create table if not exists traces (
    id bigint generated always as identity primary key,
    at timestamptz not null default now(),
    tenant text not null,
    name text not null,
    prompt text,
    model text not null,
    input int not null,
    output int not null,
    cached int not null,
    dollars double precision not null,
    ms int,
    ok boolean not null,
    error text
  )`,
  `create index if not exists traces_at_idx on traces (at desc)`,
  // Versions of a prompt and their share of the traffic (src/lib/prompts.ts).
  // note says what changed, and the shares of one name total 100.
  `create table if not exists prompts (
    name text not null,
    version int not null,
    text text not null,
    note text not null,
    share int not null default 0,
    created_at timestamptz not null default now(),
    primary key (name, version)
  )`,
  // For a call that took over from a model that failed: that model, and the
  // failure's label, never its message.
  `alter table traces
    add column if not exists fallback_from text,
    add column if not exists fallback_reason text`,
  // A copy of the tickets in the customer's ticketing system
  // (src/lib/tickets.ts). id is "owner/repo#number" and source names the
  // system and the repository. updated_at is the ticketing system's time.
  `create table if not exists tickets (
    id text primary key,
    source text not null,
    number int not null,
    title text not null,
    body text not null,
    state text not null,
    assignee text,
    labels jsonb not null default '[]',
    link text not null,
    updated_at timestamptz not null
  )`,
  `create index if not exists tickets_source_updated_at_idx
    on tickets (source, updated_at desc)`,
  // The last pull of each source: when, and how many tickets it got.
  `create table if not exists syncs (
    source text primary key,
    pulled_at timestamptz not null default now(),
    count int not null
  )`,
  // One row per write to the ticketing system. The key says what the write is
  // about, and the row is claimed before the write, so a repeated call can't
  // write twice. number and link are null until the write is recorded.
  // created_at is the first claim, claimed_at the last attempt.
  `create table if not exists filings (
    kind text not null,
    key text not null,
    number int,
    link text,
    created_at timestamptz not null default now(),
    claimed_at timestamptz not null default now(),
    primary key (kind, key)
  )`,
  // Tickets of every source in one shape (src/lib/unified.ts). id is
  // "source#key", such as "github#164". team is one of the customer's, raw the
  // source's own record, and applied what the rules changed.
  `alter table tickets
    add column if not exists key text,
    add column if not exists team text,
    add column if not exists raw jsonb,
    add column if not exists applied jsonb not null default '[]'`,
  // Once: the rows keyed "owner/repo#number" under "github:owner/repo" move to
  // the source "github", and number, which key replaces, goes. An id no longer
  // names the repository, so only the one pulled last stays.
  `do $$
  begin
    if exists (
      select from information_schema.columns
      where table_schema = current_schema()
        and table_name = 'tickets' and column_name = 'number'
    ) then
      delete from tickets where source <> (
        select source from syncs where source like 'github:%'
        order by pulled_at desc limit 1
      );
      delete from tickets as old using tickets as other
      where old.number = other.number
        and (old.updated_at, old.id) < (other.updated_at, other.id);
      update tickets
      set id = 'github#' || number, source = 'github', key = number::text;
      delete from syncs as old using syncs as other
      where old.source like 'github:%' and other.source like 'github:%'
        and (old.pulled_at, old.source) < (other.pulled_at, other.source);
      update syncs set source = 'github' where source like 'github:%';
      alter table tickets alter column key set not null, drop column number;
    end if;
  end $$`,
  // People and companies: those on tickets and those who sent documents. id is
  // "source#key", and applied is what the rules changed.
  `create table if not exists contacts (
    id text primary key,
    source text not null,
    name text,
    email text,
    phone text,
    company text,
    raw jsonb,
    applied jsonb not null default '[]',
    created_at timestamptz not null default now()
  )`,
  // What outside sources answered, and when (src/lib/cache.ts). value holds the
  // answer under "value".
  `create table if not exists cache (
    tenant text not null,
    key text not null,
    value jsonb not null,
    fetched_at timestamptz not null,
    primary key (tenant, key)
  )`,
  // One row per read of the cache: hit, stale or miss, and how old the value
  // was, 0 for a miss.
  `create table if not exists cache_reads (
    id bigint generated always as identity primary key,
    at timestamptz not null default now(),
    tenant text not null,
    outcome text not null,
    age_seconds int not null
  )`,
  // How fresh the copy of the tickets is (src/lib/sync-log.ts). A change that
  // reached the copy by webhook or pull has its lag in seconds. A row that
  // reconciliation found missed or gone has none.
  `create table if not exists sync_log (
    id bigint generated always as identity primary key,
    at timestamptz not null default now(),
    kind text not null check (kind in ('webhook', 'pull', 'missed', 'gone')),
    ticket_id text not null,
    lag_seconds int,
    check ((lag_seconds is not null) = (kind in ('webhook', 'pull')))
  )`,
  `create index if not exists sync_log_kind_at_idx on sync_log (kind, at desc)`,
  // Once: who a call or a cached value is for is now its caller, because every
  // table gets a column "tenant" of its own below. The guard asks for the new
  // name: the old one comes back with another meaning.
  `do $$
  declare
    t text;
  begin
    foreach t in array array['traces', 'cache', 'cache_reads'] loop
      if not exists (
        select from information_schema.columns
        where table_schema = current_schema()
          and table_name = t and column_name = 'caller'
      ) then
        execute format('alter table %I rename column tenant to caller', t);
      end if;
    end loop;
  end $$`,
];

const BEFORE_ISOLATION: readonly string[] = [
  ...STATEMENTS,
  // The tables of the entities in content/entities/ (pnpm generate).
  ...TABLES,
  // Who can sign in (src/lib/auth.ts): people and services.
  `create table if not exists users (
    id uuid primary key default gen_random_uuid(),
    name text not null,
    role text not null check (role in ('viewer', 'agent', 'admin')),
    created_at timestamptz not null default now()
  )`,
  // The keys they sign in with. hash is the key's SHA-256, never the key, and
  // last4 its last characters, to tell a person's keys apart. A revoked key
  // keeps its row.
  `create table if not exists keys (
    id uuid primary key default gen_random_uuid(),
    user_id uuid not null references users (id) on delete cascade,
    hash text not null unique,
    last4 text not null,
    created_at timestamptz not null default now(),
    last_used_at timestamptz,
    revoked_at timestamptz
  )`,
  `create index if not exists keys_user_id_idx on keys (user_id)`,
  // Signed-in browsers. hash is the SHA-256 of the token in the cookie, and
  // key_id the key it came from.
  `create table if not exists sessions (
    hash text primary key,
    key_id uuid not null references keys (id) on delete cascade,
    created_at timestamptz not null default now(),
    expires_at timestamptz not null
  )`,
  `create index if not exists sessions_key_id_idx on sessions (key_id)`,
  // The nightly job deletes the file of a finished document and keeps the row
  // (src/lib/retention.ts).
  `alter table inbox alter column bytes drop not null`,
  // New statements go here. A table gets its tenant column and its policy from
  // ISOLATION; a key that two tenants can both have also goes in KEYS.
];

/**
 * The role that the app's queries run as. It owns nothing and can't bypass row
 * security, so the policies below hold for it.
 */
export const APP_ROLE = "workbot_app";

// Every table above, so a new one can't be left out. Not every table in the
// database: LangGraph keeps its checkpoints there too.
const NAMES = BEFORE_ISOLATION.flatMap(
  (sql) => /^create table if not exists (\w+)/.exec(sql)?.[1] ?? [],
);

// The keys that two tenants can both have a row for: table, constraint, kind
// and the columns that follow the tenant.
const KEYS = [
  ["memories", "memories_visitor_text_key", "unique", "visitor, text"],
  ["chunks", "chunks_path_heading_key", "unique", "path, heading"],
  ["prompts", "prompts_pkey", "primary key", "name, version"],
  ["tickets", "tickets_pkey", "primary key", "id"],
  ["syncs", "syncs_pkey", "primary key", "source"],
  ["filings", "filings_pkey", "primary key", "kind, key"],
  ["contacts", "contacts_pkey", "primary key", "id"],
  ["cache", "cache_pkey", "primary key", "caller, key"],
];

// Row security: a query sees and writes only the rows of the tenant that its
// connection names in app.tenant, and no rows when it names none. Existing rows
// get the tenant of the connection that runs this, and the column's default
// fills in new ones. Each block skips what an earlier run did.
const ISOLATION: readonly string[] = [
  // Roles belong to the whole server, so another database can have made it. An
  // owner that isn't a superuser may switch to the role only once it is granted
  // (Postgres 16 and later).
  `do $$
  begin
    if not exists (select from pg_roles where rolname = '${APP_ROLE}') then
      begin
        create role ${APP_ROLE} nologin;
      exception when duplicate_object or unique_violation then null;
      end;
    end if;
    if not pg_has_role(current_user, '${APP_ROLE}',
      case when current_setting('server_version_num')::int >= 160000
        then 'set' else 'member' end
    ) then
      grant ${APP_ROLE} to current_user;
    end if;
    if not has_schema_privilege('${APP_ROLE}', current_schema(), 'usage') then
      execute format('grant usage on schema %I to ${APP_ROLE}', current_schema());
    end if;
  end $$`,
  `do $$
  declare
    t text;
  begin
    foreach t in array array[${NAMES.map((name) => `'${name}'`).join(", ")}] loop
      continue when exists (
        select from pg_policies
        where schemaname = current_schema()
          and tablename = t and policyname = 'tenant_isolation'
      );
      execute format($sql$
        alter table %1$I
          add column tenant text not null
            default nullif(current_setting('app.tenant', true), ''),
          enable row level security,
          force row level security
      $sql$, t);
      execute format($sql$
        create policy tenant_isolation on %1$I
          using (tenant = nullif(current_setting('app.tenant', true), ''))
          with check (tenant = nullif(current_setting('app.tenant', true), ''))
      $sql$, t);
      execute format(
        'grant select, insert, update, delete on %I to ${APP_ROLE}', t
      );
    end loop;
  end $$`,
  `do $$
  declare
    k record;
  begin
    for k in select * from (values
      ${KEYS.map((key) => `(${key.map((part) => `'${part}'`).join(", ")})`).join(",\n      ")}
    ) as keys (tbl, con, kind, cols) loop
      continue when exists (
        select from pg_constraint
        join pg_attribute on attrelid = conrelid and attnum = any (conkey)
        where conrelid = k.tbl::regclass
          and conname = k.con and attname = 'tenant'
      );
      execute format(
        'alter table %1$I drop constraint %2$I, add constraint %2$I %3$s (tenant, %4$s)',
        k.tbl, k.con, k.kind, k.cols
      );
    end loop;
  end $$`,
];

export const SCHEMA: readonly string[] = [
  ...BEFORE_ISOLATION,
  // Last, so that it covers every table before it.
  ...ISOLATION,
];
