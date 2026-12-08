import { STATUSES, type Status, type WorkRequest } from "@/lib/request-model";

/** How many requests have each status, with 0 for a status none have. */
export function countByStatus(
  requests: readonly Pick<WorkRequest, "status">[],
): Record<Status, number> {
  const counts = Object.fromEntries(
    STATUSES.map((status) => [status, 0]),
  ) as Record<Status, number>;
  for (const { status } of requests) counts[status] += 1;
  return counts;
}
