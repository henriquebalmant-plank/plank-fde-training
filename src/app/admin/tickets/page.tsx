import type { Metadata } from "next";
import { io } from "next/cache";
import { Suspense, type ReactNode } from "react";

import { cacheSummary } from "@/lib/cache";
import { config } from "@/lib/config";
import { customer } from "@/lib/customer";
import { query } from "@/lib/db";
import { githubEnabled } from "@/lib/github";
import { countDrift, medianLags } from "@/lib/sync-log";
import { lastSync, listTickets } from "@/lib/tickets";

import { SyncCards } from "./sync-cards";
import { SyncPanel } from "./sync-panel";
import { formatAge } from "./ticket-format";
import { Note, TicketsTable } from "./tickets-table";

export const metadata: Metadata = {
  title: "Tickets",
  description: `${customer.assistant}'s copy of the tickets in the ticketing system.`,
};

/** The periods that the cards name. */
const LAG_HOURS = 7 * 24;
const DRIFT_HOURS = 24;

// The heading is in the static shell. The copy is read per request, so the
// fallback shows until it streams in.
export default function TicketsPage() {
  const { github } = config;
  if (!githubEnabled(github)) {
    return (
      <div className="flex flex-col gap-5">
        <Heading>{customer.assistant} has no ticketing system yet.</Heading>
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
        <Copy heading={heading} />
      </Suspense>
    </div>
  );
}

async function Copy({ heading }: { heading: ReactNode }) {
  await io();
  const [tickets, sync, lag, drift, cache] = await Promise.all([
    listTickets(query, "github"),
    lastSync(query, "github"),
    medianLags(query, LAG_HOURS),
    countDrift(query, DRIFT_HOURS),
    cacheSummary(query),
  ]);
  return (
    <>
      <SyncPanel
        assistant={customer.assistant}
        age={sync && formatAge(sync.pulledAt, new Date())}
      >
        {heading}
      </SyncPanel>
      <SyncCards
        copy={{
          total: tickets.length,
          open: tickets.filter(({ state }) => state === "open").length,
        }}
        lag={lag}
        drift={drift}
        cache={cache}
      />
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
