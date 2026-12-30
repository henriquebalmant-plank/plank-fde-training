// Keeps what a slow outside source answered, with the time it was fetched, so
// whoever uses the value can say how old it is. The terminal chat loads this
// outside Next.js, so it imports neither `server-only`, `next/*` nor
// `@/lib/config`, and the caller passes the function that runs work in the
// background.
import type { Query } from "./tools";

export type CacheOptions = {
  db: Query;
  /** Whose value it is: one caller never gets another's. */
  caller: string;
  /**
   * Keeps the process alive until the replacement of a stale value is done:
   * Next's `after` in the app. Without one it just starts.
   */
  background?: (task: () => Promise<void>) => void;
};

export type Cached<T> = {
  value: T;
  fetchedAt: Date;
  /** A stale value is older than allowed, and its replacement has started. */
  outcome: "hit" | "stale" | "miss";
};

/**
 * The caller's value for the key, fetched when there is none. One older than
 * `maxAgeMs` is still returned at once, whatever its age, while a new one is
 * fetched in the background. A failed fetch is never stored: a miss throws its
 * error, and a stale value stays until a later replacement succeeds.
 *
 * The value must survive JSON. When the database is down, every read fetches.
 */
export async function cached<T>(
  { db, caller, background = (task) => void task() }: CacheOptions,
  key: string,
  maxAgeMs: number,
  fetch: () => Promise<T>,
): Promise<Cached<T>> {
  async function replace(): Promise<{ value: T; fetchedAt: Date }> {
    // Before the fetch, so the stated age is never less than the real one.
    const fetchedAt = new Date();
    const value = await fetch();
    await attempt("store a value", () =>
      // The value goes in an object, because PGlite takes a bare string for
      // JSON text. Of two fetches at the same time, the newer one stays.
      db(
        `insert into cache (caller, key, value, fetched_at)
         values ($1, $2, $3, $4)
         on conflict (tenant, caller, key) do update
         set value = excluded.value, fetched_at = excluded.fetched_at
         where excluded.fetched_at >= cache.fetched_at`,
        [caller, key, { value }, fetchedAt],
      ),
    );
    return { value, fetchedAt };
  }

  const rows = await attempt("read a value", () =>
    db<{ value: { value: T }; fetchedAt: Date }>(
      `select value, fetched_at as "fetchedAt" from cache
       where caller = $1 and key = $2`,
      [caller, key],
    ),
  );
  const row = rows?.[0];
  if (!row) {
    const fetched = await replace();
    await logRead(db, caller, "miss", 0);
    return { ...fetched, outcome: "miss" };
  }

  const age = Math.max(0, Date.now() - row.fetchedAt.getTime());
  const outcome = age < maxAgeMs ? "hit" : "stale";
  if (outcome === "stale") {
    background(async () => {
      await attempt("replace a stale value", replace);
    });
  }
  await logRead(db, caller, outcome, age);
  return { value: row.value.value, fetchedAt: row.fetchedAt, outcome };
}

/** Without the key, which can be an address that someone read. */
async function logRead(
  db: Query,
  caller: string,
  outcome: Cached<unknown>["outcome"],
  ageMs: number,
): Promise<void> {
  await attempt("log a read", () =>
    db(
      "insert into cache_reads (caller, outcome, age_seconds) values ($1, $2, $3)",
      [caller, outcome, Math.round(ageMs / 1000)],
    ),
  );
}

/** Undefined when it fails: the cache saves time, and must not break a read. */
async function attempt<T>(
  what: string,
  task: () => Promise<T>,
): Promise<T | undefined> {
  try {
    return await task();
  } catch (error) {
    // A refused connection has no message, only a code.
    const { message, code } = (error ?? {}) as Record<string, unknown>;
    console.error(`The cache could not ${what}:`, message || code || error);
  }
}

export type CacheSummary = {
  /** Every read of every caller: hits, stale reads and misses. */
  reads: number;
  /** The share of reads that were hits, from 0 to 1; 0 without reads. */
  hitRate: number;
  /** Of the reads the cache answered, stale ones too; null without any. */
  medianAgeSeconds: number | null;
};

export async function cacheSummary(db: Query): Promise<CacheSummary> {
  const [{ reads, hits, median }] = await db<{
    reads: number;
    hits: number;
    median: number | null;
  }>(
    `select count(*)::int as reads,
       (count(*) filter (where outcome = 'hit'))::int as hits,
       percentile_cont(0.5) within group (order by age_seconds)
         filter (where outcome <> 'miss') as median
     from cache_reads`,
  );
  return {
    reads,
    hitRate: reads === 0 ? 0 : hits / reads,
    medianAgeSeconds: median === null ? null : Math.round(median),
  };
}
