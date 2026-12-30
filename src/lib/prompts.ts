// Versioned prompts, in the prompts table. Versions are only added, never
// edited, so a label such as workbot/system@2 always means the same text.
// Each has a share of the traffic, and the shares of one prompt total 100.
// The terminal scripts load this file too, so the query function comes in as
// `db`.

import type { Query } from "./tools";

/** The web chat's system prompt. */
export const SYSTEM = "workbot/system";

export type PromptVersion = {
  name: string;
  version: number;
  text: string;
  note: string;
  share: number;
  createdAt: Date;
};

/** The version one caller gets. label names it in traces: workbot/system@2. */
export type LivePrompt = { version: number; text: string; label: string };

/** How often addVersion tries again when another call took its number. */
const MAX_ATTEMPTS = 10;

const COLUMNS = `name, version, text, note, share, created_at as "createdAt"`;

/** Stores version 1 with all the traffic, unless the prompt has a version. */
export async function seedPrompt(
  db: Query,
  name: string,
  text: string,
): Promise<void> {
  // Version 1 always comes first, so the primary key is the whole check, and
  // it holds when two requests seed at once.
  await db(
    `insert into prompts (name, version, text, note, share)
     values ($1, 1, $2, 'The first version, from the code.', 100)
     on conflict (tenant, name, version) do nothing`,
    [name, text],
  );
}

/** Every version of the prompt, newest first. */
export async function versions(
  db: Query,
  name: string,
): Promise<PromptVersion[]> {
  return db<PromptVersion>(
    `select ${COLUMNS} from prompts where name = $1 order by version desc`,
    [name],
  );
}

export async function versionOf(
  db: Query,
  name: string,
  version: number,
): Promise<PromptVersion | undefined> {
  const [row] = await db<PromptVersion>(
    `select ${COLUMNS} from prompts where name = $1 and version = $2`,
    [name, version],
  );
  return row;
}

/**
 * Stores the text as the next version. It gets no traffic until setShares
 * gives it some. The prompt must have been seeded.
 */
export async function addVersion(
  db: Query,
  name: string,
  text: string,
  note: string,
): Promise<PromptVersion> {
  if ((await versions(db, name)).length === 0) {
    throw new Error(`There is no prompt named ${name}.`);
  }
  // Two calls at once can pick the same number. The second one to insert gets
  // no row back, and picks again.
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
    const [row] = await db<PromptVersion>(
      `insert into prompts (name, version, text, note)
       select $1::text, max(version) + 1, $2::text, $3::text
       from prompts where name = $1::text
       on conflict (tenant, name, version) do nothing
       returning ${COLUMNS}`,
      [name, text, note],
    );
    if (row) return row;
  }
  throw new Error(`Could not add a version of ${name}. Try again.`);
}

/**
 * Splits the traffic, as { version: percent }. Versions left out get 0, so
 * { 1: 100 } rolls back to version 1. Throws, and changes nothing, unless the
 * shares are whole numbers that total 100 and every version exists.
 */
export async function setShares(
  db: Query,
  name: string,
  shares: Record<number, number>,
): Promise<void> {
  const split = Object.entries(shares).map(
    ([version, share]) => [Number(version), share] as const,
  );
  for (const [, share] of split) {
    if (!Number.isInteger(share) || share < 0 || share > 100) {
      throw new Error("Each share must be a whole number from 0 to 100.");
    }
  }
  const total = split.reduce((sum, [, share]) => sum + share, 0);
  if (total !== 100) {
    throw new Error(`The shares must total 100, not ${total}.`);
  }
  const known = new Set((await versions(db, name)).map((row) => row.version));
  const unknown = split.find(([version]) => !known.has(version));
  if (unknown) {
    throw new Error(`${name} has no version ${unknown[0]}.`);
  }

  // One statement, so no request sees half of a split.
  const whens = split.map(
    (_, i) => `when $${2 * i + 2}::int then $${2 * i + 3}::int`,
  );
  await db(
    `update prompts set share = case version ${whens.join(" ")} else 0 end
     where name = $1`,
    [name, ...split.flat()],
  );
}

/**
 * The version this caller gets: always the same one until the shares change.
 * The first call stores `seed` as version 1.
 */
export async function promptOf(
  db: Query,
  name: string,
  caller: string,
  seed: string,
): Promise<LivePrompt> {
  let live = await withTraffic(db, name);
  if (live.length === 0) {
    await seedPrompt(db, name, seed);
    live = await withTraffic(db, name);
  }
  const bucket = bucketOf(caller);
  let end = 0;
  for (const { version, text, share } of live) {
    end += share;
    if (bucket < end) return { version, text, label: `${name}@${version}` };
  }
  throw new Error(`The shares of ${name} don't total 100.`);
}

type Live = Pick<PromptVersion, "version" | "text" | "share">;

function withTraffic(db: Query, name: string): Promise<Live[]> {
  return db<Live>(
    `select version, text, share from prompts
     where name = $1 and share > 0 order by version`,
    [name],
  );
}

/** A number from 0 to 99 that depends only on the caller (FNV-1a, 32 bits). */
function bucketOf(caller: string): number {
  let hash = 0x811c9dc5;
  for (const byte of new TextEncoder().encode(caller)) {
    hash = Math.imul(hash ^ byte, 0x01000193);
  }
  return (hash >>> 0) % 100;
}
