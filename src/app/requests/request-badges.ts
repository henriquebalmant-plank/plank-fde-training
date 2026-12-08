import type { ComponentProps } from "react";

import type { Badge } from "@/components/ui/badge";
import type { Priority, Status } from "@/lib/request-model";

type BadgeVariant = ComponentProps<typeof Badge>["variant"];

/** How loud each priority looks in the list: urgent stands out most. */
export const PRIORITY_BADGE: Record<Priority, BadgeVariant> = {
  urgent: "destructive",
  high: "default",
  medium: "secondary",
  low: "outline",
};

/** Open work is filled in; finished work fades to an outline. */
export const STATUS_BADGE: Record<Status, BadgeVariant> = {
  open: "default",
  in_progress: "secondary",
  done: "outline",
};
