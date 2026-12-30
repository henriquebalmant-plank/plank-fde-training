import type { ReactNode } from "react";

import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

import { formatDuration, formatLag } from "./ticket-format";

export type SyncCardsProps = {
  /** How many tickets the copy has, and how many of them are open. */
  copy: { total: number; open: number };
  /** Median seconds over the last 7 days; null for a path without a change. */
  lag: { webhook: number | null; pull: number | null };
  /** What reconciliation found in the last day. */
  drift: { missed: number; gone: number };
  /** `hitRate` is from 0 to 1. */
  cache: { reads: number; hitRate: number; medianAgeSeconds: number | null };
};

const VALUE = "text-3xl font-semibold tabular-nums";
const SMALL = "text-[13px]/5 text-muted-foreground";

/** How fresh the copy is, and how much the page cache saves. */
export function SyncCards({ copy, lag, drift, cache }: SyncCardsProps) {
  const changed = lag.webhook !== null || lag.pull !== null;
  return (
    <ul
      aria-label="Sync and cache"
      className="grid grid-cols-1 gap-4 sm:grid-cols-2"
    >
      <Item title="Copy" note={copyNote(copy)}>
        <p className={VALUE}>{copy.total}</p>
      </Item>
      <Item
        title="Median lag"
        note={
          changed
            ? "Changes of the last 7 days"
            : "No change in the last 7 days"
        }
      >
        <Pair
          values={[
            ["by webhook", formatLag(lag.webhook)],
            ["by pull", formatLag(lag.pull)],
          ]}
        />
      </Item>
      <Item title="Reconciliation" note="Found in the last day">
        <Pair
          values={[
            ["missed", drift.missed],
            ["gone", drift.gone],
          ]}
        />
      </Item>
      <Item title="Page cache" note={cacheNote(cache)}>
        <p className={VALUE}>
          {cache.reads === 0 ? "None" : `${Math.round(cache.hitRate * 100)}%`}
        </p>
      </Item>
    </ul>
  );
}

function Item({
  title,
  note,
  children,
}: {
  title: string;
  note: string;
  children: ReactNode;
}) {
  return (
    <li>
      <Card className="h-full gap-2">
        <CardHeader>
          <CardTitle className="text-sm text-muted-foreground">
            <h2>{title}</h2>
          </CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-2">
          {children}
          <p className={SMALL}>{note}</p>
        </CardContent>
      </Card>
    </li>
  );
}

/** Two values side by side, each with its label under it. */
function Pair({ values }: { values: [label: string, value: ReactNode][] }) {
  return (
    <dl className="flex flex-wrap gap-x-6 gap-y-2">
      {values.map(([label, value]) => (
        // Reversed, because a dt comes before its dd.
        <div key={label} className="flex flex-col-reverse">
          <dt className={SMALL}>{label}</dt>
          <dd className={VALUE}>{value}</dd>
        </div>
      ))}
    </dl>
  );
}

function copyNote({ total, open }: SyncCardsProps["copy"]): string {
  if (total === 0) return "tickets";
  if (total === 1) return `ticket, ${open === 1 ? "open" : "closed"}`;
  return `tickets, ${open === 0 ? "none" : open} of them open`;
}

function cacheNote({ reads, medianAgeSeconds }: SyncCardsProps["cache"]) {
  if (reads === 0) return "No reads yet";
  const hits = `hits in ${reads} ${reads === 1 ? "read" : "reads"}.`;
  // Without one, every read was a miss.
  return medianAgeSeconds === null
    ? hits
    : `${hits} Median age served: ${formatDuration(medianAgeSeconds)}.`;
}
