import Link from "next/link";

import type { Notification, Recipient } from "@/lib/notify";
import { TEAM_LABELS } from "@/lib/request-model";

import { formatTime } from "./date-format";

const RECIPIENT_LABELS: Record<Recipient, string> = {
  uploader: "Uploader",
  reviewers: "Reviewers",
  ops: "Ops",
  ...TEAM_LABELS,
};

/** The messages WorkBot sent, each linked to the page it is about. */
export function OutboxList({
  notifications,
}: {
  notifications: readonly Notification[];
}) {
  if (notifications.length === 0) {
    return (
      <p className="rounded-[10px] border border-dashed border-input px-6 py-7 text-center text-[15px] text-muted-foreground">
        Nothing sent yet.
      </p>
    );
  }
  return (
    <ul className="divide-y rounded-[14px] border text-[15px]/5.5">
      {notifications.map(({ id, recipient, message, link, createdAt }) => (
        <li key={id} className="flex flex-wrap gap-x-4 gap-y-1 px-4 py-3">
          <span className="flex-[0_0_88px] font-medium">
            {RECIPIENT_LABELS[recipient]}
          </span>
          <span className="flex-[1_1_320px] wrap-anywhere">
            <Link
              href={link}
              className="underline underline-offset-4 hover:text-chat-accent"
            >
              {message}
            </Link>
          </span>
          <time
            dateTime={createdAt.toISOString()}
            className="text-[13px]/5.5 text-muted-foreground"
          >
            {formatTime(createdAt)}
          </time>
        </li>
      ))}
    </ul>
  );
}
