import { PendingButton } from "@/components/pending-button";
import { STATUSES, STATUS_LABELS, type Status } from "@/lib/request-model";

import { setStatus } from "./actions";

type StatusButtonsProps = {
  requestId: string;
  current: Status;
};

/**
 * One button per status the request is not in. Each is a plain form posting to
 * a Server Action, so it works before (or without) JavaScript, and only the
 * pressed button shows that its change is running.
 */
export function StatusButtons({ requestId, current }: StatusButtonsProps) {
  return (
    <div className="flex flex-wrap gap-2">
      {STATUSES.filter((status) => status !== current).map((status) => (
        <form key={status} action={setStatus.bind(null, requestId, status)}>
          <PendingButton busy="Saving…" variant="outline">
            Mark as {STATUS_LABELS[status]}
          </PendingButton>
        </form>
      ))}
    </div>
  );
}
