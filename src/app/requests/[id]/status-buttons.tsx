import { Button } from "@/components/ui/button";
import { STATUSES, STATUS_LABELS, type Status } from "@/lib/request-model";

import { setStatus } from "./actions";

type StatusButtonsProps = {
  requestId: string;
  current: Status;
};

/**
 * One button per status the request is not in. A plain form posting to a
 * Server Action, so it works before (or without) JavaScript.
 */
export function StatusButtons({ requestId, current }: StatusButtonsProps) {
  return (
    <form className="flex flex-wrap gap-2">
      {STATUSES.filter((status) => status !== current).map((status) => (
        <Button
          key={status}
          type="submit"
          variant="outline"
          formAction={setStatus.bind(null, requestId, status)}
        >
          Mark as {STATUS_LABELS[status]}
        </Button>
      ))}
    </form>
  );
}
