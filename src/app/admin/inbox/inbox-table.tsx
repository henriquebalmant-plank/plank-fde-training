import Link from "next/link";
import type { ComponentProps } from "react";

import { fieldLabel } from "@/components/document-fields";
import { PendingButton } from "@/components/pending-button";
import { Badge } from "@/components/ui/badge";
import {
  Table,
  TableBody,
  TableCaption,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { DOCUMENT_LABELS } from "@/lib/document-model";
import {
  INBOX_STATUS_LABELS,
  type InboxItem,
  type InboxStatus,
} from "@/lib/inbox-model";

import { review } from "./actions";
import { formatTime } from "./date-format";

/** Only a document that needs someone has the accent color. */
const STATUS_BADGE: Record<
  InboxStatus,
  Pick<ComponentProps<typeof Badge>, "variant" | "className">
> = {
  received: { variant: "secondary" },
  extracted: { variant: "secondary" },
  awaiting_review: { className: "bg-chat-accent/10 text-chat-accent" },
  stored: { variant: "default" },
  rejected: { variant: "outline", className: "text-muted-foreground" },
  expired: { variant: "outline", className: "text-muted-foreground" },
  failed: { className: "bg-chat-danger/6 text-chat-danger" },
};

/** Filed or closed: nobody has anything left to check. */
const DONE: readonly InboxStatus[] = ["stored", "rejected", "expired"];

const CELL = "py-3 pr-4 pl-0 align-top whitespace-normal";
const HEAD = "h-auto py-3 pr-4 pl-0 text-[13px] text-muted-foreground";

/** The uploaded documents, with a decision to make on those that wait. */
export function InboxTable({
  items,
  canReview,
}: {
  items: readonly InboxItem[];
  /** Whether the person may decide on a document. */
  canReview: boolean;
}) {
  if (items.length === 0) {
    return (
      <p className="rounded-[10px] border border-dashed border-input px-6 py-12 text-center text-[15px] text-muted-foreground">
        No documents yet.
      </p>
    );
  }
  return (
    <Table className="min-w-[720px] table-fixed text-[15px]/5.5">
      <TableCaption className="sr-only">Uploaded documents</TableCaption>
      <TableHeader>
        <TableRow className="hover:bg-transparent">
          <TableHead scope="col" className={`${HEAD} w-[28%]`}>
            Document
          </TableHead>
          <TableHead scope="col" className={`${HEAD} w-[14%]`}>
            Kind
          </TableHead>
          <TableHead scope="col" className={`${HEAD} w-[15%]`}>
            Status
          </TableHead>
          <TableHead scope="col" className={`${HEAD} w-[15%]`}>
            To check
          </TableHead>
          <TableHead scope="col" className={`${HEAD} w-[28%]`}>
            Request
          </TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {items.map((item) => (
          <InboxRow key={item.id} item={item} canReview={canReview} />
        ))}
      </TableBody>
    </Table>
  );
}

function InboxRow({
  item,
  canReview,
}: {
  item: InboxItem;
  canReview: boolean;
}) {
  const { variant, className } = STATUS_BADGE[item.status];
  const toCheck = DONE.includes(item.status) ? [] : item.review;
  return (
    <TableRow data-status={item.status} className="hover:bg-transparent">
      <TableHead scope="row" className={`${CELL} h-auto font-normal`}>
        <div className="font-medium wrap-anywhere">{item.name}</div>
        <time
          dateTime={item.createdAt.toISOString()}
          className="text-[13px]/5 text-muted-foreground"
        >
          {formatTime(item.createdAt)}
        </time>
      </TableHead>
      <TableCell className={CELL}>
        {item.kind && DOCUMENT_LABELS[item.kind]}
      </TableCell>
      <TableCell className={CELL}>
        <Badge
          variant={variant}
          className={`h-6 text-[13px] font-semibold ${className ?? ""}`}
        >
          {INBOX_STATUS_LABELS[item.status]}
        </Badge>
      </TableCell>
      <TableCell className={CELL}>
        {/* One label for the list: "Due date, tax". */}
        {fieldLabel(toCheck.join(", "))}
      </TableCell>
      <TableCell className={CELL}>
        <Outcome item={item} canReview={canReview} />
      </TableCell>
    </TableRow>
  );
}

/** What became of the document, or the buttons that decide it. */
function Outcome({ item, canReview }: { item: InboxItem; canReview: boolean }) {
  if (item.status === "awaiting_review") {
    if (!canReview) {
      return (
        <p className="text-sm text-muted-foreground">Waiting for an agent.</p>
      );
    }
    return (
      <div className="flex flex-wrap gap-2">
        <form action={review.bind(null, item.id, "approved")}>
          <PendingButton
            busy="Approving…"
            aria-label={`Approve ${item.name}`}
            className="h-11 rounded-[10px] px-3.5"
          >
            Approve
          </PendingButton>
        </form>
        <form action={review.bind(null, item.id, "rejected")}>
          <PendingButton
            busy="Rejecting…"
            variant="outline"
            aria-label={`Reject ${item.name}`}
            className="h-11 rounded-[10px] border-[#a1a1a1] px-3.5"
          >
            Reject
          </PendingButton>
        </form>
      </div>
    );
  }
  if (item.status === "rejected") {
    return <p className="text-sm text-muted-foreground">Nothing was filed.</p>;
  }
  if (item.status === "expired") {
    return (
      <p className="text-sm text-muted-foreground">
        Nobody reviewed it in time. Nothing was filed.
      </p>
    );
  }
  if (item.status === "failed") {
    return (
      <p className="text-sm wrap-anywhere text-chat-danger">{item.error}</p>
    );
  }
  if (item.status === "stored" && item.requestId) {
    return (
      <Link
        href={`/requests/${item.requestId}`}
        className="wrap-anywhere underline underline-offset-4 hover:text-chat-accent"
      >
        {item.requestTitle ?? "Open the request"}
      </Link>
    );
  }
  return null;
}
