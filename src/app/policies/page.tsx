import type { Metadata } from "next";
import Link from "next/link";

import { Badge } from "@/components/ui/badge";
import { listPolicies } from "@/lib/policies";
import { TEAM_LABELS } from "@/lib/request-model";

export const metadata: Metadata = {
  title: "Policies",
  description: "Company policies, each owned by a team.",
};

// listPolicies() is a cached read of files that only change with a deploy,
// so the whole page prerenders at build time.
export default async function PoliciesPage() {
  const policies = await listPolicies();

  return (
    <main className="mx-auto w-full max-w-5xl px-4 py-10 sm:px-6">
      <h1 className="text-2xl font-semibold tracking-tight">Policies</h1>
      <p className="mt-2 text-muted-foreground">
        How we work, written down. Each policy is owned by the team named on it.
      </p>

      <ul className="mt-6 divide-y rounded-lg border">
        {policies.map((policy) => (
          <li key={policy.slug} className="p-4">
            <div className="flex flex-wrap items-center gap-2">
              <Link
                href={`/policies/${policy.slug}`}
                className="font-medium underline-offset-4 hover:underline"
              >
                {policy.title}
              </Link>
              <Badge variant="secondary">{TEAM_LABELS[policy.owner]}</Badge>
            </div>
            <p className="mt-1 text-sm text-muted-foreground">
              {policy.summary}
            </p>
          </li>
        ))}
      </ul>
    </main>
  );
}
