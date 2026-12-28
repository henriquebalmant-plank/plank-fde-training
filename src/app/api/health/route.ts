import { connection } from "next/server";

import { config } from "@/lib/config";
import { query } from "@/lib/db";

import type { HealthResponse } from "./types";

// A database that neither answers nor refuses must not hold the check open.
const DATABASE_TIMEOUT_MS = 3000;

export async function GET() {
  // With Cache Components on, a handler that touches no request data is
  // prerendered at build time. A health check must answer live, so wait for
  // the request first.
  await connection();

  const database = await checkDatabase();
  const body: HealthResponse = {
    status: database === "ok" ? "ok" : "error",
    database,
    commit: config.commit,
  };
  return Response.json(body, {
    status: database === "ok" ? 200 : 503,
    headers: { "Cache-Control": "no-store" },
  });
}

async function checkDatabase(): Promise<HealthResponse["database"]> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => reject(new Error(`No answer in ${DATABASE_TIMEOUT_MS} ms`)),
      DATABASE_TIMEOUT_MS,
    );
  });
  try {
    // The race stops the wait, not the query. It also handles the query's
    // rejection if that comes after the limit.
    await Promise.race([query("select 1"), timeout]);
    return "ok";
  } catch (error) {
    console.error("Health check: database unreachable", error);
    return "unreachable";
  } finally {
    clearTimeout(timer);
  }
}
