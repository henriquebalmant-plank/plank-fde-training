// The database schema, run in order every time the app connects. Each
// statement must be safe to run again (`if not exists`). Never edit or remove
// a statement once it has shipped: databases that already ran it won't run
// the new version. Add a new statement at the end instead.
export const SCHEMA: readonly string[] = [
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
];
