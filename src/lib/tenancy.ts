// How a connection to the database becomes one tenant's: src/lib/db.ts,
// cli/db.ts and mcp/database.ts share these steps. The scripts load it as plain
// Node, so it imports neither `server-only` nor `@/lib/config`.
//
// Row security (src/lib/schema.ts) keeps the tenants apart. It holds only for a
// connection that runs as APP_ROLE and names its tenant in app.tenant.
import { APP_ROLE, SCHEMA } from "./schema";

type Run = (
  text: string,
  params?: unknown[],
) => PromiseLike<Record<string, unknown>[]>;

/**
 * The database to open. Neon's pooled URL drops a session's settings, so the
 * unpooled one comes first. An in-memory DATABASE_URL still wins: the tests and
 * the evals ask for it on the command line, over the URLs in .env.local.
 */
export function chooseUrl(
  url: string | undefined,
  unpooled: string | undefined,
): string | undefined {
  if (url?.startsWith("memory://")) return url;
  return unpooled || url;
}

/**
 * Runs the schema as the tables' owner. The tenant comes first, because rows
 * from before there were tenants become this one's.
 */
export async function applySchema(run: Run, tenant: string): Promise<void> {
  await run("select set_config('app.tenant', $1, false)", [tenant]);
  for (const statement of SCHEMA) await run(statement);
}

/** Startup settings for a Postgres connection that serves the tenant. */
export function sessionOptions(tenant: string): string {
  // A space or a backslash would start another setting.
  if (!/^[a-z0-9-]+$/.test(tenant)) {
    throw new Error(`Invalid tenant "${tenant}".`);
  }
  return `-c role=${APP_ROLE} -c app.tenant=${tenant}`;
}

/** Throws unless the connection runs as APP_ROLE for this tenant. */
export async function checkSession(run: Run, tenant: string): Promise<void> {
  const [row] = await run(
    `select current_user::text as role,
       current_setting('app.tenant', true) as tenant`,
  );
  if (row?.role === APP_ROLE && row.tenant === tenant) return;
  throw new Error(
    `The database connection has the role "${row?.role}" and the tenant "${row?.tenant ?? ""}", not "${APP_ROLE}" and "${tenant}". A pooled URL drops these settings: set DATABASE_URL_UNPOOLED.`,
  );
}

/**
 * The same for the embedded database, whose one connection first runs the
 * schema and then gives up the owner's rights.
 */
export async function prepareEmbedded(run: Run, tenant: string): Promise<void> {
  await applySchema(run, tenant);
  await run(`set role ${APP_ROLE}`);
  await checkSession(run, tenant);
}
