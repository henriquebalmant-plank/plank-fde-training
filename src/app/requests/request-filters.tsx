import { useId } from "react";
import Link from "next/link";

import {
  STATUSES,
  STATUS_LABELS,
  type RequestFilter,
} from "@/lib/request-model";
import { TEAMS, TEAM_LABELS } from "@/lib/teams";
import { cn } from "@/lib/utils";

/** The /requests URL for a filter; params left undefined are dropped. */
export function requestsHref(filter: RequestFilter): string {
  const params = new URLSearchParams();
  if (filter.team) params.set("team", filter.team);
  if (filter.status) params.set("status", filter.status);
  const query = params.toString();
  return query ? `/requests?${query}` : "/requests";
}

type Option = { label: string; filter: RequestFilter; active: boolean };

/**
 * Two rows of links, one per filter. Each link keeps the other filter, and
 * "All" removes its own. Plain links, so filtering needs no client JavaScript.
 */
export function RequestFilters({ filter }: { filter: RequestFilter }) {
  const teamOptions: Option[] = [
    {
      label: "All",
      filter: { ...filter, team: undefined },
      active: !filter.team,
    },
    ...TEAMS.map((team) => ({
      label: TEAM_LABELS[team],
      filter: { ...filter, team },
      active: filter.team === team,
    })),
  ];
  const statusOptions: Option[] = [
    {
      label: "All",
      filter: { ...filter, status: undefined },
      active: !filter.status,
    },
    ...STATUSES.map((status) => ({
      label: STATUS_LABELS[status],
      filter: { ...filter, status },
      active: filter.status === status,
    })),
  ];

  return (
    <nav aria-label="Filter requests" className="flex flex-col gap-2 text-sm">
      <FilterRow label="Team" options={teamOptions} />
      <FilterRow label="Status" options={statusOptions} />
    </nav>
  );
}

function FilterRow({ label, options }: { label: string; options: Option[] }) {
  const labelId = useId();

  return (
    <div
      role="group"
      aria-labelledby={labelId}
      className="flex flex-wrap items-baseline gap-x-2 gap-y-1"
    >
      <span id={labelId} className="font-medium">
        {label}:
      </span>
      {options.map((option, i) => (
        <span key={option.label} className="flex items-baseline gap-x-2">
          {i > 0 && (
            <span aria-hidden="true" className="text-muted-foreground">
              ·
            </span>
          )}
          <Link
            href={requestsHref(option.filter)}
            aria-current={option.active ? "true" : undefined}
            className={cn(
              "rounded-sm underline-offset-4 hover:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
              option.active
                ? "font-semibold text-foreground underline"
                : "text-muted-foreground",
            )}
          >
            {option.label}
          </Link>
        </span>
      ))}
    </div>
  );
}
