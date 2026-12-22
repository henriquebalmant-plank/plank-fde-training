import { Markdown } from "@/components/chat/markdown";
import { InvestigateButton } from "@/components/investigate-button";
import { Badge } from "@/components/ui/badge";
import type { Report } from "@/lib/reports";
import {
  PRIORITY_LABELS,
  STATUS_LABELS,
  TEAM_LABELS,
  type WorkRequest,
} from "@/lib/request-model";

import { PRIORITY_BADGE, STATUS_BADGE } from "../request-badges";
import { investigateRequest } from "./actions";
import { StatusButtons } from "./status-buttons";

// UTC so the date doesn't depend on the server's time zone.
const dateFormat = new Intl.DateTimeFormat("en-US", {
  dateStyle: "medium",
  timeZone: "UTC",
});

// Four decimals: a run on a small model can cost less than a cent.
const costFormat = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  minimumFractionDigits: 2,
  maximumFractionDigits: 4,
});

type RequestDetailProps = {
  request: WorkRequest;
  /** The latest research report, when there is one. */
  report?: Report;
};

export function RequestDetail({ request, report }: RequestDetailProps) {
  return (
    <article className="flex flex-col gap-6">
      <header className="flex flex-col gap-3">
        <h1 className="text-2xl font-semibold tracking-tight">
          {request.title}
        </h1>
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <Badge variant="outline">{TEAM_LABELS[request.team]}</Badge>
          <Badge variant={PRIORITY_BADGE[request.priority]}>
            {PRIORITY_LABELS[request.priority]}
          </Badge>
          <Badge variant={STATUS_BADGE[request.status]}>
            {STATUS_LABELS[request.status]}
          </Badge>
          <span className="text-muted-foreground">
            Created{" "}
            <time dateTime={request.createdAt}>
              {dateFormat.format(new Date(request.createdAt))}
            </time>
          </span>
        </div>
      </header>

      <p className="whitespace-pre-wrap">{request.details}</p>

      <section aria-label="Status" className="border-t pt-6">
        <h2 className="text-sm font-medium text-muted-foreground">Status</h2>
        <p className="mt-2">
          <Badge variant={STATUS_BADGE[request.status]}>
            {STATUS_LABELS[request.status]}
          </Badge>
        </p>
        <div className="mt-4">
          <StatusButtons requestId={request.id} current={request.status} />
        </div>
      </section>

      <Research requestId={request.id} report={report} />
    </article>
  );
}

function Research({
  requestId,
  report,
}: {
  requestId: string;
  report?: Report;
}) {
  return (
    <section aria-label="Research" className="border-t pt-6">
      <h2 className="text-sm font-medium text-muted-foreground">Research</h2>
      {report ? (
        <>
          <p className="mt-2 text-sm text-muted-foreground">
            <time dateTime={report.createdAt.toISOString()}>
              {dateFormat.format(report.createdAt)}
            </time>
            {` · ${report.findings.length} ${report.findings.length === 1 ? "finding" : "findings"} · ${costFormat.format(report.dollars)}`}
          </p>
          <div className="mt-4">
            <Markdown>{report.report}</Markdown>
          </div>
        </>
      ) : (
        <p className="mt-2 text-sm text-muted-foreground">No report yet.</p>
      )}
      <form action={investigateRequest.bind(null, requestId)} className="mt-4">
        <InvestigateButton />
      </form>
    </section>
  );
}
