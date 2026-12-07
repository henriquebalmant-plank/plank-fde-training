import "server-only";

// The only module that reads process.env (see AGENTS.md). Each variable is
// read by its literal name and validated when this module first loads. A bad
// value throws, so every request that depends on it (including /api/health)
// fails loudly with a 500 instead of running on wrong config.

const APP_ENVS = ["production", "preview", "development", "local"] as const;

export type AppEnv = (typeof APP_ENVS)[number];

function parseAppEnv(value: string | undefined): AppEnv {
  // Vercel sets VERCEL_ENV on its builds and deployments; anything else is local.
  if (value === undefined || value === "") return "local";
  if ((APP_ENVS as readonly string[]).includes(value)) return value as AppEnv;
  throw new Error(
    `Invalid VERCEL_ENV "${value}": expected one of ${APP_ENVS.join(", ")}.`,
  );
}

function optional(value: string | undefined): string | null {
  return value === undefined || value === "" ? null : value;
}

export const env = {
  /** Where the app runs: a Vercel environment, or "local". */
  appEnv: parseAppEnv(process.env.VERCEL_ENV),
  /** Git commit the deployment was built from; null outside Vercel. */
  commitSha: optional(process.env.VERCEL_GIT_COMMIT_SHA),
} as const;
