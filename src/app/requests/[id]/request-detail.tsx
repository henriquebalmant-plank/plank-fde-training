import { Markdown } from "@/components/chat/markdown";
import { DocumentFields } from "@/components/document-fields";
import { FileUpload } from "@/components/file-upload";
import { PendingButton } from "@/components/pending-button";
import { RecordingQuestion } from "@/components/recording-question";
import { Badge } from "@/components/ui/badge";
import { DOCUMENT_LABELS } from "@/lib/document-model";
import type { StoredDocument } from "@/lib/documents-store";
import { formatLength, parseTimeline } from "@/lib/recording-model";
import type { Recording } from "@/lib/recordings";
import type { Report } from "@/lib/reports";
import {
  PRIORITY_LABELS,
  STATUS_LABELS,
  type WorkRequest,
} from "@/lib/request-model";
import { TEAM_LABELS } from "@/lib/teams";

import { PRIORITY_BADGE, STATUS_BADGE } from "../request-badges";
import {
  askAboutRecording,
  attachRecording,
  investigateRequest,
} from "./actions";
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

// Under the 50 MB at which next.config.ts stops a Server Action, which covers
// the whole form and not only the file.
const MAX_RECORDING_BYTES = 49 * 1024 * 1024;

type RequestDetailProps = {
  request: WorkRequest;
  /** The latest research report, when there is one. */
  report?: Report;
  /** The documents it was filed from, newest first. */
  documents?: StoredDocument[];
  /** What WorkBot read in the recordings attached to it, newest first. */
  recordings?: Recording[];
  /** Whether the person may change anything here. Without it, all is read only. */
  canAct?: boolean;
  /** Whether this server can read an upload: only on your machine. */
  canAttach?: boolean;
};

export function RequestDetail({
  request,
  report,
  documents = [],
  recordings = [],
  canAct = false,
  canAttach = false,
}: RequestDetailProps) {
  return (
    <article className="flex flex-col gap-6">
      <header className="flex flex-col gap-3">
        <h1 className="text-2xl font-semibold tracking-tight wrap-anywhere">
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

      <p className="wrap-anywhere whitespace-pre-wrap">{request.details}</p>

      {/* Only a document that filed the request has a place here, so most
          requests have none. */}
      {documents.length > 0 && <Documents documents={documents} />}

      <section aria-label="Status" className="border-t pt-6">
        <h2 className="text-sm font-medium text-muted-foreground">Status</h2>
        <p className="mt-2">
          <Badge variant={STATUS_BADGE[request.status]}>
            {STATUS_LABELS[request.status]}
          </Badge>
        </p>
        {canAct && (
          <div className="mt-4">
            <StatusButtons requestId={request.id} current={request.status} />
          </div>
        )}
      </section>

      <Research requestId={request.id} report={report} canAct={canAct} />

      <Recordings
        requestId={request.id}
        recordings={recordings}
        canAct={canAct}
        canAttach={canAct && canAttach}
      />
    </article>
  );
}

function Research({
  requestId,
  report,
  canAct,
}: {
  requestId: string;
  report?: Report;
  canAct: boolean;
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
      {canAct && (
        <form
          action={investigateRequest.bind(null, requestId)}
          className="mt-4"
        >
          <PendingButton busy="Investigating…">Investigate</PendingButton>
        </form>
      )}
    </section>
  );
}

function Documents({ documents }: { documents: StoredDocument[] }) {
  return (
    <section
      aria-label="Documents"
      className="flex flex-col gap-5 border-t pt-6"
    >
      <h2 className="text-sm font-medium text-muted-foreground">Documents</h2>
      {documents.map((document) => (
        <DocumentCard key={document.id} document={document} />
      ))}
    </section>
  );
}

function DocumentCard({ document }: { document: StoredDocument }) {
  const { type, name, data, confidence, review, createdAt } = document;
  return (
    <article className="flex flex-col gap-4 rounded-[14px] border p-5 text-[15px]">
      <div className="flex flex-col gap-0.5">
        <h3 className="text-base font-semibold wrap-anywhere">{name}</h3>
        <p className="text-sm text-muted-foreground">
          {DOCUMENT_LABELS[type]} · Read{" "}
          <time dateTime={createdAt.toISOString()}>
            {dateFormat.format(createdAt)}
          </time>
          {review.length > 0 &&
            ` · ${review.length} ${review.length === 1 ? "field" : "fields"} to check`}
        </p>
      </div>
      <DocumentFields data={data} confidence={confidence} review={review} />
    </article>
  );
}

function Recordings({
  requestId,
  recordings,
  canAct,
  canAttach,
}: {
  requestId: string;
  recordings: Recording[];
  canAct: boolean;
  canAttach: boolean;
}) {
  return (
    <section
      aria-label="Recordings"
      className="flex flex-col gap-5 border-t pt-6"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-sm font-medium text-muted-foreground">
          Recordings
        </h2>
        {canAttach && (
          <FileUpload
            action={attachRecording.bind(null, requestId)}
            name="recording"
            accept="video/*"
            label="Attach a recording"
            busy="Reading the recording…"
            maxBytes={MAX_RECORDING_BYTES}
          />
        )}
      </div>
      {recordings.length === 0 && (
        <p className="text-sm text-muted-foreground">No recordings yet.</p>
      )}
      {recordings.map((recording) => (
        <RecordingCard
          key={recording.id}
          recording={recording}
          canAsk={canAct}
        />
      ))}
    </section>
  );
}

function RecordingCard({
  recording,
  canAsk,
}: {
  recording: Recording;
  canAsk: boolean;
}) {
  const { id, name, seconds, summary, createdAt } = recording;
  return (
    <article className="flex flex-col gap-4 rounded-[14px] border p-5 text-[15px]">
      <div className="flex flex-col gap-0.5">
        <h3 className="text-base font-semibold wrap-anywhere">{name}</h3>
        <p className="text-sm text-muted-foreground">
          {formatLength(seconds)} · Read{" "}
          <time dateTime={createdAt.toISOString()}>
            {dateFormat.format(createdAt)}
          </time>
        </p>
      </div>
      <ol>
        {parseTimeline(summary).map(({ span, text }, index) => (
          <li
            key={index}
            className="grid grid-cols-[96px_minmax(0,1fr)] gap-3 border-t py-2.5"
          >
            <span className="text-muted-foreground tabular-nums">{span}</span>
            <span className="wrap-anywhere">{text}</span>
          </li>
        ))}
      </ol>
      {canAsk && <RecordingQuestion ask={askAboutRecording.bind(null, id)} />}
    </article>
  );
}
