import type { Metadata } from "next";
import { Suspense } from "react";

import { VoiceLine } from "@/components/voice-line";
import { requireUser } from "@/lib/current-user";
import { customer } from "@/lib/customer";
import { TEAM_LABELS } from "@/lib/teams";

export const metadata: Metadata = {
  title: "Voice",
  description: `Tell ${customer.assistant} what happened and it files the request.`,
};

export default function VoicePage() {
  return (
    <main className="mx-auto w-full max-w-3xl flex-1 px-4 py-7 sm:px-6 sm:py-10">
      <Suspense
        fallback={<p className="text-muted-foreground">Loading the line…</p>}
      >
        <Line />
      </Suspense>
    </main>
  );
}

async function Line() {
  await requireUser("agent");
  return <VoiceLine assistant={customer.assistant} teamLabels={TEAM_LABELS} />;
}
