import type { InboxItem, InboxStatus } from "@/lib/inbox-model";

/** A run is still working on these, or waiting for someone. */
const MOVING: readonly InboxStatus[] = [
  "received",
  "extracted",
  "awaiting_review",
];

/** A run writes its last outbox line in a step after the final status. */
const SETTLE_MS = 10_000;

/** Whether the page can still change without anyone touching it. */
export function stillMoving(
  items: readonly Pick<InboxItem, "status" | "updatedAt">[],
  now = Date.now(),
): boolean {
  return items.some(
    ({ status, updatedAt }) =>
      MOVING.includes(status) || now - updatedAt.getTime() < SETTLE_MS,
  );
}
