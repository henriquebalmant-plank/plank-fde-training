import { Suspense } from "react";
import type { Metadata } from "next";
import Link from "next/link";

import { buttonVariants } from "@/components/ui/button";
import { listRequests } from "@/lib/requests";

import { RequestsTable } from "./requests-table";

export const metadata: Metadata = {
  title: "Requests",
  description: "Every work request filed in WorkBot, newest first.",
};

// The heading and button are in the static shell. The list is read per
// request: listRequests() awaits io(), so the prerender stops at the Suspense
// boundary and ships its fallback instead.
export default function RequestsPage() {
  return (
    <main className="mx-auto w-full max-w-5xl px-4 py-10 sm:px-6">
      <div className="flex items-center justify-between gap-4">
        <h1 className="text-2xl font-semibold tracking-tight">Requests</h1>
        <Link href="/requests/new" className={buttonVariants()}>
          New request
        </Link>
      </div>

      <div className="mt-6">
        <Suspense
          fallback={<p className="text-muted-foreground">Loading requests…</p>}
        >
          <RequestList />
        </Suspense>
      </div>
    </main>
  );
}

async function RequestList() {
  const requests = await listRequests();
  return <RequestsTable requests={requests} />;
}
