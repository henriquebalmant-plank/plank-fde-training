import { Suspense } from "react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";

import { buttonVariants } from "@/components/ui/button";
import { Track } from "@/lib/analytics";
import { getRequest } from "@/lib/requests";

import { RequestDetail } from "./request-detail";

export const metadata: Metadata = {
  title: "Request",
  description: "A work request filed in WorkBot.",
};

// The back link is in the static shell. The id and the request are read per
// request, so they sit behind the Suspense boundary (Cache Components).
export default function RequestPage({ params }: PageProps<"/requests/[id]">) {
  return (
    <main className="mx-auto w-full max-w-3xl px-4 py-10 sm:px-6">
      <Link
        href="/requests"
        className={buttonVariants({ variant: "ghost", size: "sm" })}
      >
        ← Back to requests
      </Link>

      <div className="mt-6">
        <Suspense
          fallback={<p className="text-muted-foreground">Loading request…</p>}
        >
          {params.then(({ id }) => (
            <RequestContent id={id} />
          ))}
        </Suspense>
      </div>
    </main>
  );
}

async function RequestContent({ id }: { id: string }) {
  const request = await getRequest(id);
  if (!request) notFound();
  return (
    <>
      <RequestDetail request={request} />
      <Suspense fallback={null}>
        <Track
          event="request_viewed"
          properties={{
            requestId: request.id,
            team: request.team,
            status: request.status,
          }}
        />
      </Suspense>
    </>
  );
}
