import "server-only";

// The only module that reads process.env (see AGENTS.md). Each variable is
// read by its literal name and validated when this module first loads. A bad
// value throws, so every request that depends on it (including /api/health)
// fails loudly with a 500 instead of running on wrong config.
//
// Vercel sets both variables on every build and deployment. On your machine
// they are unset, and the fallbacks below apply.

const ENVIRONMENTS = ["production", "preview", "development", "local"] as const;

export type Environment = (typeof ENVIRONMENTS)[number];

const LOCAL = "local";

function parseEnvironment(value: string | undefined): Environment {
  if (value === undefined || value === "") return LOCAL;
  if ((ENVIRONMENTS as readonly string[]).includes(value)) {
    return value as Environment;
  }
  throw new Error(
    `Invalid VERCEL_ENV "${value}": expected one of ${ENVIRONMENTS.join(", ")}.`,
  );
}

function shortCommit(value: string | undefined): string {
  if (value === undefined || value === "") return LOCAL;
  return value.slice(0, 7);
}

export const config = {
  /** Vercel environment the app runs in, or "local" on your machine. */
  environment: parseEnvironment(process.env.VERCEL_ENV),
  /** First 7 characters of the deployed commit SHA, or "local". */
  commit: shortCommit(process.env.VERCEL_GIT_COMMIT_SHA),
} as const;
