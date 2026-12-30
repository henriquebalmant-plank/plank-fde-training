import Link from "next/link";

import { countByStatus } from "@/app/admin/count-by-status";
import { STATUS_BADGE } from "@/app/requests/request-badges";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { STATUSES, STATUS_LABELS, type WorkRequest } from "@/lib/request-model";
import { TEAM_LABELS } from "@/lib/teams";

const LATEST_COUNT = 5;

/** Request counts per status and the latest requests. Expects newest first. */
export function OverviewContent({
  requests,
}: {
  requests: readonly WorkRequest[];
}) {
  const counts = countByStatus(requests);
  const latest = requests.slice(0, LATEST_COUNT);

  return (
    <>
      <section aria-labelledby="status-counts" className="mt-6">
        <h2 id="status-counts" className="sr-only">
          Requests by status
        </h2>
        <ul className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          {STATUSES.map((status) => (
            <li key={status} data-status={status}>
              <Card>
                <CardHeader>
                  <CardTitle className="text-muted-foreground">
                    {STATUS_LABELS[status]}
                  </CardTitle>
                </CardHeader>
                <CardContent>
                  <p className="text-3xl font-semibold tabular-nums">
                    {counts[status]}
                  </p>
                </CardContent>
              </Card>
            </li>
          ))}
        </ul>
      </section>

      <section aria-labelledby="latest-requests" className="mt-10">
        <div className="flex items-baseline justify-between gap-4">
          <h2
            id="latest-requests"
            className="text-lg font-semibold tracking-tight"
          >
            Latest requests
          </h2>
          <Link
            href="/requests"
            className="text-sm text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
          >
            View all requests
          </Link>
        </div>
        {latest.length === 0 ? (
          <p className="mt-4 text-muted-foreground">No requests yet.</p>
        ) : (
          <ul className="mt-4 divide-y rounded-xl ring-1 ring-foreground/10">
            {latest.map((request) => (
              <li
                key={request.id}
                className="flex items-center justify-between gap-4 px-4 py-3"
              >
                <div className="min-w-0">
                  <p className="truncate font-medium">
                    <Link
                      href={`/requests/${request.id}`}
                      className="underline-offset-4 hover:underline"
                    >
                      {request.title}
                    </Link>
                  </p>
                  <p className="text-sm text-muted-foreground">
                    {TEAM_LABELS[request.team]}
                  </p>
                </div>
                <Badge variant={STATUS_BADGE[request.status]}>
                  {STATUS_LABELS[request.status]}
                </Badge>
              </li>
            ))}
          </ul>
        )}
      </section>
    </>
  );
}
