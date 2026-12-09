import { connection } from "next/server";

import { config } from "@/lib/config";
import { query } from "@/lib/db";

import type { HealthResponse } from "./types";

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
  try {
    await query("select 1");
    return "ok";
  } catch (error) {
    console.error("Health check: database unreachable", error);
    return "unreachable";
  }
}
