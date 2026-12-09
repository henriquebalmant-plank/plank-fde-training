import "server-only";

// The only module that reads process.env (see AGENTS.md). Each variable is
// read by its literal name and validated when this module first loads. A bad
// value throws. Pages prerendered at build time (such as /admin/settings) load
// this module, so a bad value fails `next build` and the deploy never goes out.
//
// Vercel sets VERCEL_ENV and VERCEL_GIT_COMMIT_SHA on every build and
// deployment; DATABASE_URL comes from the Neon integration there and from
// .env.local on your machine. Unset values fall back as described below.

// The values Vercel sets. "local" is only the fallback when VERCEL_ENV is
// unset, never a value to set by hand.
const VERCEL_ENVIRONMENTS = ["production", "preview", "development"] as const;

const LOCAL = "local";

export type Environment = (typeof VERCEL_ENVIRONMENTS)[number] | typeof LOCAL;

function parseEnvironment(value: string | undefined): Environment {
  if (value === undefined || value === "") return LOCAL;
  if ((VERCEL_ENVIRONMENTS as readonly string[]).includes(value)) {
    return value as Environment;
  }
  throw new Error(
    `Invalid VERCEL_ENV "${value}": expected one of ${VERCEL_ENVIRONMENTS.join(", ")}, or unset on your machine.`,
  );
}

function shortCommit(value: string | undefined): string {
  if (value === undefined || value === "") return LOCAL;
  return value.slice(0, 7);
}

// postgres:// or postgresql:// (Neon writes the second) connects to a Postgres
// server; memory:// opens an in-memory database (tests). Unset opens an
// embedded database in .data/pg, for running without a server.
const DATABASE_URL_SCHEMES = ["postgres://", "postgresql://", "memory://"];

function parseDatabaseUrl(
  value: string | undefined,
  environment: Environment,
): string | undefined {
  if (value === undefined || value === "") {
    // Vercel functions have no lasting disk, so the embedded database would
    // lose every request. Fail the build instead of deploying that.
    if (environment === "production" || environment === "preview") {
      throw new Error(
        `DATABASE_URL is required on Vercel (${environment}). Connect a database, such as Neon, to the project.`,
      );
    }
    return undefined;
  }
  if (DATABASE_URL_SCHEMES.some((scheme) => value.startsWith(scheme))) {
    return value;
  }
  throw new Error(
    `Invalid DATABASE_URL: expected it to start with ${DATABASE_URL_SCHEMES.join(", ")}, or to be unset.`,
  );
}

const environment = parseEnvironment(process.env.VERCEL_ENV);

export const config = {
  /** Vercel environment the app runs in, or "local" on your machine. */
  environment,
  /** Where requests are stored; undefined means the embedded database. */
  databaseUrl: parseDatabaseUrl(process.env.DATABASE_URL, environment),
  /** First 7 characters of the deployed commit SHA, or "local". */
  commit: shortCommit(process.env.VERCEL_GIT_COMMIT_SHA),
} as const;
