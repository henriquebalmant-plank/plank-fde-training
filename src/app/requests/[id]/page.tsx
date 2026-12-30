import { cache, Suspense } from "react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";

import { buttonVariants } from "@/components/ui/button";
import { Track } from "@/lib/analytics";
import { config } from "@/lib/config";
import { currentUser, requireUser } from "@/lib/current-user";
import { customer } from "@/lib/customer";
import { listDocuments } from "@/lib/documents-store";
import { listRecordings } from "@/lib/recordings";
import { latestReport } from "@/lib/reports";
import { getRequest } from "@/lib/requests";
import { permits } from "@/lib/roles";

import { RequestDetail } from "./request-detail";

// The metadata and the page both need the request: cache() makes that one read
// per render.
const readRequest = cache(getRequest);

export async function generateMetadata({
  params,
}: Pick<PageProps<"/requests/[id]">, "params">): Promise<Metadata> {
  // The title is part of the request, so a stranger gets the same one for any
  // id. Every role can read requests. The page itself sends them to sign in.
  const user = await currentUser();
  const request = user && (await readRequest((await params).id));
  return {
    title: request?.title ?? "Request",
    description: `A work request filed in ${customer.assistant}.`,
  };
}

/** Seconds the page's actions may take: some run for minutes. */
export const maxDuration = 300;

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
  const { role } = await requireUser("viewer");
  const [request, report, documents, recordings] = await Promise.all([
    readRequest(id),
    latestReport(id),
    listDocuments(id),
    listRecordings(id),
  ]);
  if (!request) notFound();
  return (
    <>
      <RequestDetail
        request={request}
        report={report}
        documents={documents}
        recordings={recordings}
        canAct={permits(role, "agent")}
        // Vercel has no ffmpeg and stops request bodies at 4.5 MB.
        canAttach={config.environment === "local"}
      />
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
