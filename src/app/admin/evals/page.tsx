import type { Metadata } from "next";
import { io } from "next/cache";
import { Suspense } from "react";

import { requireUser } from "@/lib/current-user";
import { customer } from "@/lib/customer";
import { query } from "@/lib/db";
import { readScoreboard } from "@/lib/scoreboard";
import { failovers } from "@/lib/tracing";

import { EvalsReport } from "./evals-report";

export const metadata: Metadata = {
  title: "Evals",
  description: `How well ${customer.assistant} does each task, run by run.`,
};

// The heading is in the static shell. The numbers are read per request, so the
// fallback shows until they stream in. The files come with the function
// (outputFileTracingIncludes in next.config.ts).
export default function EvalsPage() {
  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Evals</h1>
        <p className="mt-1 text-[15px]/5.5 text-muted-foreground">
          How well {customer.assistant} does each task, scored from 0 to 1 on
          the same cases every time.
        </p>
      </div>
      <Suspense fallback={<Loading />}>
        <Report />
      </Suspense>
    </div>
  );
}

async function Report() {
  await requireUser("viewer");
  await io();
  const [scoreboard, fallbacks] = await Promise.all([
    readScoreboard(),
    failovers(query, 24),
  ]);
  return <EvalsReport scoreboard={scoreboard} fallbacks={fallbacks} />;
}

function Loading() {
  return (
    <div aria-busy="true">
      <p className="sr-only">Loading the evals…</p>
      <div className="h-44 animate-pulse rounded-[10px] bg-muted" />
    </div>
  );
}
