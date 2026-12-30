import type { Metadata } from "next";
import { io } from "next/cache";
import { Suspense, type ReactNode } from "react";

import { config } from "@/lib/config";
import { query } from "@/lib/db";
import { githubEnabled } from "@/lib/github";
import { githubSource, lastSync, listTickets } from "@/lib/tickets";

import { SyncPanel } from "./sync-panel";
import { formatAge } from "./ticket-format";
import { Note, TicketsTable } from "./tickets-table";

export const metadata: Metadata = {
  title: "Tickets",
  description: "WorkBot's copy of the tickets in the ticketing system.",
};

// The heading is in the static shell. The copy is read per request, so the
// fallback shows until it streams in.
export default function TicketsPage() {
  const { github } = config;
  if (!githubEnabled(github)) {
    return (
      <div className="flex flex-col gap-5">
        <Heading>WorkBot has no ticketing system yet.</Heading>
        <Note>
          Not configured. Set GITHUB_TOKEN and GITHUB_REPO to copy a
          repository&apos;s issues here.
        </Note>
      </div>
    );
  }

  const heading = (
    <Heading>
      A copy of the issues in{" "}
      <a
        href={`https://github.com/${github.repo}/issues`}
        className="wrap-anywhere text-foreground underline underline-offset-3 hover:text-chat-accent"
      >
        {github.repo}
      </a>
      .
    </Heading>
  );
  return (
    <div className="flex flex-col gap-5">
      <Suspense fallback={<Loading heading={heading} />}>
        <Copy repo={github.repo} heading={heading} />
      </Suspense>
    </div>
  );
}

async function Copy({ repo, heading }: { repo: string; heading: ReactNode }) {
  await io();
  const source = githubSource(repo);
  const [tickets, sync] = await Promise.all([
    listTickets(query, source),
    lastSync(query, source),
  ]);
  return (
    <>
      <SyncPanel
        age={sync && formatAge(sync.pulledAt, new Date())}
        total={tickets.length}
      >
        {heading}
      </SyncPanel>
      <TicketsTable tickets={tickets} pulled={sync !== undefined} />
    </>
  );
}

function Heading({ children }: { children: ReactNode }) {
  return (
    <div>
      <h1 className="text-2xl font-semibold tracking-tight">Tickets</h1>
      <p className="mt-1 text-[15px]/5.5 text-muted-foreground">{children}</p>
    </div>
  );
}

function Loading({ heading }: { heading: ReactNode }) {
  return (
    <>
      {heading}
      <div aria-busy="true">
        <p className="sr-only">Loading the tickets…</p>
        <div className="h-30 animate-pulse rounded-[10px] bg-muted" />
      </div>
    </>
  );
}
