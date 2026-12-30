import type { Metadata } from "next";
import { Suspense } from "react";

import { Generator } from "@/components/generator";
import { requireUser } from "@/lib/current-user";
import { customer } from "@/lib/customer";
import { permits } from "@/lib/roles";
import { TEAM_LABELS } from "@/lib/teams";

export const metadata: Metadata = {
  title: "Dashboards",
  description: `Describe a page and ${customer.assistant} builds it from live requests.`,
};

export default function DashboardsPage() {
  return (
    <main className="mx-auto w-full max-w-5xl px-4 pt-5 pb-8 sm:px-6 sm:pt-8 sm:pb-12">
      <h1 className="text-2xl font-semibold tracking-tight">Dashboards</h1>
      <Suspense
        fallback={
          <p className="mt-2.5 text-[15px] text-muted-foreground">Loading…</p>
        }
      >
        <Builder />
      </Suspense>
    </main>
  );
}

async function Builder() {
  const { role } = await requireUser("viewer");
  return (
    <Generator
      assistant={customer.assistant}
      teamLabels={TEAM_LABELS}
      canFile={permits(role, "agent")}
    />
  );
}
