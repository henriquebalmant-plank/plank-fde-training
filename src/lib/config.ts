import "server-only";

// The only module that reads process.env (see AGENTS.md). Each variable is
// read by its literal name and validated when this module first loads. A bad
// value throws. Pages prerendered at build time (such as /admin/settings) load
// this module, so a bad value fails `next build` and the deploy never goes out.
//
// Vercel sets both variables on every build and deployment. On your machine
// they are unset, and the fallbacks below apply.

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

export const config = {
  /** Vercel environment the app runs in, or "local" on your machine. */
  environment: parseEnvironment(process.env.VERCEL_ENV),
  /** First 7 characters of the deployed commit SHA, or "local". */
  commit: shortCommit(process.env.VERCEL_GIT_COMMIT_SHA),
} as const;
