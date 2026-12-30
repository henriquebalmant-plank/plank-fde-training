import { Suspense } from "react";
import type { Metadata } from "next";
import Link from "next/link";

import { buttonVariants } from "@/components/ui/button";
import { requireUser } from "@/lib/current-user";
import { customer } from "@/lib/customer";
import { listRequests } from "@/lib/requests";
import { permits } from "@/lib/roles";
import { RequestFilterSchema } from "@/lib/teams";

import { RequestFilters } from "./request-filters";
import { RequestsTable } from "./requests-table";

export const metadata: Metadata = {
  title: "Requests",
  description: `Every work request filed in ${customer.assistant}, newest first.`,
};

// The heading is in the static shell. The filters, list and button are
// read per request: they await searchParams, and listRequests() awaits io(),
// so the prerender stops at the Suspense boundary and ships its fallback.
export default function RequestsPage({ searchParams }: PageProps<"/requests">) {
  return (
    <main className="mx-auto w-full max-w-5xl px-4 py-10 sm:px-6">
      <div className="flex items-center justify-between gap-4">
        <h1 className="text-2xl font-semibold tracking-tight">Requests</h1>
        <Suspense fallback={null}>
          <NewRequestLink />
        </Suspense>
      </div>

      <div className="mt-6">
        <Suspense
          fallback={<p className="text-muted-foreground">Loading requests…</p>}
        >
          <FilteredRequestList searchParams={searchParams} />
        </Suspense>
      </div>
    </main>
  );
}

async function NewRequestLink() {
  const { role } = await requireUser("viewer");
  if (!permits(role, "agent")) return null;
  return (
    <Link href="/requests/new" className={buttonVariants()}>
      New request
    </Link>
  );
}

async function FilteredRequestList({
  searchParams,
}: Pick<PageProps<"/requests">, "searchParams">) {
  const { role } = await requireUser("viewer");
  // Unknown values parse to undefined, so a bad link shows the full list.
  const filter = RequestFilterSchema.parse(await searchParams);
  const requests = await listRequests(filter);
  return (
    <div className="flex flex-col gap-6">
      <RequestFilters filter={filter} />
      <RequestsTable
        requests={requests}
        filtered={Boolean(filter.team || filter.status)}
        canFile={permits(role, "agent")}
      />
    </div>
  );
}
