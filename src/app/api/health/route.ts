import { connection } from "next/server";

import { config } from "@/lib/config";

export async function GET() {
  // With Cache Components on, a handler that touches no request data is
  // prerendered at build time. A health check must answer live, so wait for
  // the request first.
  await connection();

  return Response.json(
    { status: "ok", commit: config.commit },
    { headers: { "Cache-Control": "no-store" } },
  );
}
