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
];
