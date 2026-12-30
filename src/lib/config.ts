import "server-only";

import { customer } from "@/lib/customer";
import { parseRoutes } from "@/lib/routing";
import { chooseUrl } from "@/lib/tenancy";

// The only module that reads process.env (see AGENTS.md), but for CUSTOMER in
// customer.ts. Each variable is
// read by its literal name and validated when this module first loads. A bad
// value throws. Pages prerendered at build time (such as /admin/settings) load
// this module, so a bad value fails `next build` and the deploy never goes out.
//
// Vercel sets VERCEL_ENV and VERCEL_GIT_COMMIT_SHA on every build and
// deployment; DATABASE_URL comes from the Neon integration there and from
// .env.local on your machine. Unset values fall back as described below.
// The PostHog, model, Inngest and GitHub variables are optional everywhere: CI builds
// without any key, and a model call without its provider's key fails when it
// is sent.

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

// PostHog's US cloud, where this project lives. Set POSTHOG_HOST to use
// another region (https://eu.i.posthog.com) or a self-hosted instance.
const DEFAULT_POSTHOG_HOST = "https://us.i.posthog.com";

/**
 * The PostHog project key, or undefined when unset, which turns tracking off.
 * Only a project key (phc_) can be set here: it can write events but not
 * read them. The personal key (phx_) reads data and must never reach the app.
 */
function posthogKey(value: string | undefined): string | undefined {
  if (value === undefined || value === "") return undefined;
  if (!value.startsWith("phc_")) {
    throw new Error(
      'Invalid POSTHOG_KEY: expected a PostHog project key starting with "phc_".',
    );
  }
  return value;
}

function posthogHost(value: string | undefined): string {
  if (value === undefined || value === "") return DEFAULT_POSTHOG_HOST;
  const url = URL.canParse(value) ? new URL(value) : undefined;
  // The project key travels in each event, so only https, except for a
  // PostHog running on this machine.
  const local = url?.hostname === "localhost" || url?.hostname === "127.0.0.1";
  if (url?.protocol !== "https:" && !(local && url?.protocol === "http:")) {
    throw new Error(
      `Invalid POSTHOG_HOST "${value}": expected an https URL (http only for localhost).`,
    );
  }
  return value.replace(/\/+$/, "");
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

/** An empty value, such as a bare NAME= line, counts as unset. */
function optional(value: string | undefined): string | undefined {
  return value === "" ? undefined : value;
}

/** The rehearsed outage. On Vercel it would take the chat down for everyone. */
function parseOutage(
  value: string | undefined,
  environment: Environment,
): string | undefined {
  if (value === undefined || value === "") return undefined;
  if (environment === "production" || environment === "preview") {
    throw new Error(
      `OUTAGE can't be set on Vercel (${environment}): it makes model calls fail on purpose.`,
    );
  }
  return value;
}

const DEFAULT_ALERT_DAILY_DOLLARS = 5;

function dailyDollars(value: string | undefined): number {
  if (value === undefined || value === "") return DEFAULT_ALERT_DAILY_DOLLARS;
  const dollars = Number(value);
  if (!Number.isFinite(dollars) || dollars <= 0) {
    throw new Error(
      `Invalid ALERT_DAILY_DOLLARS "${value}": expected a positive number, or unset for ${DEFAULT_ALERT_DAILY_DOLLARS}.`,
    );
  }
  return dollars;
}

/** The repository whose issues are the tickets, as "owner/name". */
function githubRepo(value: string | undefined): string | undefined {
  if (value === undefined || value === "") return undefined;
  if (!/^[\w.-]+\/[\w.-]+$/.test(value)) {
    throw new Error(`Invalid GITHUB_REPO "${value}": expected "owner/name".`);
  }
  return value;
}

const environment = parseEnvironment(process.env.VERCEL_ENV);

export const config = {
  /** CUSTOMER: read by customer.ts, which the terminal scripts load too. */
  customer: customer.id,
  /** Vercel environment the app runs in, or "local" on your machine. */
  environment,
  /** Where requests are stored; undefined means the embedded database. */
  databaseUrl: parseDatabaseUrl(
    chooseUrl(process.env.DATABASE_URL, process.env.DATABASE_URL_UNPOOLED),
    environment,
  ),
  /** First 7 characters of the deployed commit SHA, or "local". */
  commit: shortCommit(process.env.VERCEL_GIT_COMMIT_SHA),
  posthog: {
    /** PostHog project key; analytics sends nothing when it is undefined. */
    key: posthogKey(process.env.POSTHOG_KEY),
    /** PostHog ingestion host, without a trailing slash. */
    host: posthogHost(process.env.POSTHOG_HOST),
  },
  /** ROUTES: the first route of some tasks (src/lib/routing.ts). */
  routes: parseRoutes(process.env.ROUTES),
  /** OUTAGE: a provider or model id whose calls all fail (src/lib/fallback.ts). */
  outage: parseOutage(process.env.OUTAGE, environment),
  anthropicApiKey: optional(process.env.ANTHROPIC_API_KEY),
  openaiApiKey: optional(process.env.OPENAI_API_KEY),
  /** Registers the web_search tool when set. */
  braveSearchKey: optional(process.env.BRAVE_SEARCH_KEY),
  /** Knowledge search ranks by meaning when set, and by words otherwise. */
  voyageApiKey: optional(process.env.VOYAGE_API_KEY),
  /** The workflow engine (src/inngest/client.ts); no signing key is dev mode. */
  inngest: {
    eventKey: optional(process.env.INNGEST_EVENT_KEY),
    signingKey: optional(process.env.INNGEST_SIGNING_KEY),
  },
  /** The ticketing system (src/lib/github.ts); off unless both are set. */
  github: {
    token: optional(process.env.GITHUB_TOKEN),
    repo: githubRepo(process.env.GITHUB_REPO),
    /** Signs GitHub's webhook calls; the webhook refuses all without it. */
    webhookSecret: optional(process.env.GITHUB_WEBHOOK_SECRET),
  },
  /** A day's model spend above this many dollars alerts ops (src/inngest/watch.ts). */
  alertDailyDollars: dailyDollars(process.env.ALERT_DAILY_DOLLARS),
} as const;
