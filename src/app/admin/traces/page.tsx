import type { Metadata } from "next";
import { io } from "next/cache";
import { Suspense } from "react";

import { requireUser } from "@/lib/current-user";
import { customer } from "@/lib/customer";
import { query } from "@/lib/db";
import { traceSummary } from "@/lib/tracing";

import { TracesReport } from "./traces-report";

export const metadata: Metadata = {
  title: "Traces",
  description: `What ${customer.assistant}'s model calls cost and how long they took.`,
};

// The heading is in the static shell. The numbers are read per request, so the
// fallback shows until they stream in.
export default function TracesPage() {
  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Traces</h1>
        <p className="mt-1 text-[15px]/5.5 text-muted-foreground">
          Every model call in the last 24 hours. Costs and timings only, never
          what was said.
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
  return <TracesReport summary={await traceSummary(query, 24)} />;
}

function Loading() {
  return (
    <div aria-busy="true">
      <p className="sr-only">Loading the traces…</p>
      <div className="h-30 animate-pulse rounded-[10px] bg-muted" />
    </div>
  );
}
