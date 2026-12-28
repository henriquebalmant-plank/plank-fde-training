import "server-only";

// The only module in the site that reads process.env (see AGENTS.md). Each
// variable is read by its literal name and validated when this module first
// loads, so a bad value fails `next build` and never reaches a deploy.

const LOCAL_APP_URL = "http://localhost:3000";

function parseAppUrl(
  raw: string | undefined,
  vercelEnv: string | undefined,
): string {
  const unset = raw === undefined || raw === "";
  // A deployed site that links to localhost sends every visitor to their own
  // machine. Vercel's development environment is your machine, so it may.
  if (unset && (vercelEnv === "production" || vercelEnv === "preview")) {
    throw new Error(
      `WORKBOT_APP_URL is required on Vercel (${vercelEnv}). Set it to the URL of the WorkBot app.`,
    );
  }
  const value = unset ? LOCAL_APP_URL : raw;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error(
      `Invalid WORKBOT_APP_URL "${value}": expected an absolute http(s) URL.`,
    );
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new Error(
      `Invalid WORKBOT_APP_URL "${value}": expected an http or https URL.`,
    );
  }
  return url.href;
}

export const config = {
  /** Where the WorkBot app runs; the site links to it. */
  appUrl: parseAppUrl(process.env.WORKBOT_APP_URL, process.env.VERCEL_ENV),
} as const;
