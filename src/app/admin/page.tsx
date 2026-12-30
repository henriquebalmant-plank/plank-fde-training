import type { Metadata } from "next";
import { Suspense } from "react";

import { OverviewContent } from "@/app/admin/overview-content";
import { requireUser } from "@/lib/current-user";
import { customer } from "@/lib/customer";
import { listRequests } from "@/lib/requests";

export const metadata: Metadata = {
  title: "Admin overview",
  description: `An overview of the requests in ${customer.assistant}.`,
};

// The heading is in the static shell. The counts and latest requests are read
// per request (listRequests awaits io()), so the fallback shows until they
// stream in, and a newly filed request changes them.
export default function AdminOverviewPage() {
  return (
    <>
      <h1 className="text-2xl font-semibold tracking-tight">Overview</h1>
      <Suspense fallback={<OverviewFallback />}>
        <Overview />
      </Suspense>
    </>
  );
}

async function Overview() {
  await requireUser("viewer");
  const requests = await listRequests();
  return <OverviewContent requests={requests} />;
}

function OverviewFallback() {
  return (
    <div aria-busy="true" className="mt-6">
      <p className="sr-only">Loading requests…</p>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        {[0, 1, 2].map((i) => (
          <div key={i} className="h-28 animate-pulse rounded-xl bg-muted" />
        ))}
      </div>
      <div className="mt-10 h-48 animate-pulse rounded-xl bg-muted" />
    </div>
  );
}
