import { connection } from "next/server";

import { env } from "@/lib/env";

export async function GET() {
  // With Cache Components on, a handler that touches no request data is
  // prerendered at build time. A health check must answer live, so wait for
  // the request first.
  await connection();

  return Response.json(
    {
      status: "ok",
      environment: env.appEnv,
      commit: env.commitSha,
      timestamp: new Date().toISOString(),
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}
