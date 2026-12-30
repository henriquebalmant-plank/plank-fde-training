import Link from "next/link";

import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import {
  Table,
  TableBody,
  TableCaption,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  PRIORITY_LABELS,
  STATUS_LABELS,
  type WorkRequest,
} from "@/lib/request-model";
import { TEAM_LABELS } from "@/lib/teams";

import { PRIORITY_BADGE, STATUS_BADGE } from "./request-badges";

// UTC so the date doesn't depend on the server's time zone.
const dateFormat = new Intl.DateTimeFormat("en-US", {
  dateStyle: "medium",
  timeZone: "UTC",
});

export function RequestsTable({
  requests,
  filtered = false,
  canFile = false,
}: {
  requests: WorkRequest[];
  /** Whether a filter is applied, which changes what an empty list says. */
  filtered?: boolean;
  /** Whether the person may file one, which an empty list then offers. */
  canFile?: boolean;
}) {
  if (requests.length === 0 && filtered) {
    return (
      <div className="flex flex-col items-center gap-4 rounded-lg border border-dashed px-6 py-12 text-center">
        <p className="text-muted-foreground">
          No requests match these filters.
        </p>
        <Link
          href="/requests"
          className={buttonVariants({ variant: "outline" })}
        >
          Clear filters
        </Link>
      </div>
    );
  }

  if (requests.length === 0) {
    return (
      <div className="flex flex-col items-center gap-4 rounded-lg border border-dashed px-6 py-12 text-center">
        <p className="text-muted-foreground">No requests yet.</p>
        {canFile && (
          <Link
            href="/requests/new"
            className={buttonVariants({ variant: "outline" })}
          >
            File the first request
          </Link>
        )}
      </div>
    );
  }

  return (
    <Table>
      <TableCaption className="sr-only">Requests</TableCaption>
      <TableHeader>
        <TableRow>
          <TableHead scope="col">Title</TableHead>
          <TableHead scope="col">Team</TableHead>
          <TableHead scope="col">Priority</TableHead>
          <TableHead scope="col">Status</TableHead>
          <TableHead scope="col">Created</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {requests.map((request) => (
          <TableRow key={request.id}>
            <TableHead
              scope="row"
              className="h-auto p-2 whitespace-normal wrap-anywhere"
            >
              {/* The width is on a block inside: a cell may ignore min-width. */}
              <div className="min-w-48">
                <Link
                  href={`/requests/${request.id}`}
                  className="underline-offset-4 hover:underline"
                >
                  {request.title}
                </Link>
              </div>
            </TableHead>
            <TableCell>{TEAM_LABELS[request.team]}</TableCell>
            <TableCell>
              <Badge variant={PRIORITY_BADGE[request.priority]}>
                {PRIORITY_LABELS[request.priority]}
              </Badge>
            </TableCell>
            <TableCell>
              <Badge variant={STATUS_BADGE[request.status]}>
                {STATUS_LABELS[request.status]}
              </Badge>
            </TableCell>
            <TableCell>
              <time dateTime={request.createdAt}>
                {dateFormat.format(new Date(request.createdAt))}
              </time>
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}
