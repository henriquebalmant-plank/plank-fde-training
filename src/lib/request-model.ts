import { z } from "zod";

import { customer } from "./customer";

// The shape of a work request: schemas, allowed values and display labels.
// No storage code here, so Client Components can import it too.

/** The customer's team ids. CustomerSchema makes sure there is at least one. */
export const TEAMS = customer.teams.map(({ id }) => id) as [
  string,
  ...string[],
];
export const PRIORITIES = ["low", "medium", "high", "urgent"] as const;
export const STATUSES = ["open", "in_progress", "done"] as const;

export type Team = (typeof TEAMS)[number];
export type Priority = (typeof PRIORITIES)[number];
export type Status = (typeof STATUSES)[number];

export const TEAM_LABELS: Record<Team, string> = Object.fromEntries(
  customer.teams.map(({ id, label }) => [id, label]),
);

export const PRIORITY_LABELS: Record<Priority, string> = {
  low: "Low",
  medium: "Medium",
  high: "High",
  urgent: "Urgent",
};

export const STATUS_LABELS: Record<Status, string> = {
  open: "Open",
  in_progress: "In progress",
  done: "Done",
};

/**
 * Postgres refuses a NUL character, and a browser sends a textarea's line break
 * as \r\n, which would count twice against a length limit.
 */
const clean = (text: string) =>
  text.replaceAll("\0", "").replace(/\r\n?/g, "\n");

/** What someone submits: from the intake form (FormData) or the API (JSON). */
export const NewRequestSchema = z.object({
  title: z
    .string()
    .overwrite(clean)
    .trim()
    .min(1, "Enter a title.")
    .max(120, "Keep the title under 120 characters."),
  details: z
    .string()
    .overwrite(clean)
    .trim()
    .min(1, "Describe what you need.")
    .max(2000, "Keep the details under 2,000 characters."),
  team: z.enum(TEAMS, "Choose a team."),
  priority: z.enum(PRIORITIES, "Choose a priority.").default("medium"),
});

/** A stored request: the submission plus what the system adds. */
export const WorkRequestSchema = NewRequestSchema.extend({
  id: z.uuid(),
  status: z.enum(STATUSES),
  createdAt: z.iso.datetime(),
});

/**
 * Filters for the requests list, from the URL's search params. An unknown or
 * repeated value becomes undefined, so `?team=legal` shows the unfiltered list
 * instead of an error.
 */
export const RequestFilterSchema = z.object({
  team: z.enum(TEAMS).optional().catch(undefined),
  status: z.enum(STATUSES).optional().catch(undefined),
});

export type RequestFilter = z.infer<typeof RequestFilterSchema>;

/** Input before parsing: priority may be left out. */
export type NewRequestInput = z.input<typeof NewRequestSchema>;
export type NewRequest = z.infer<typeof NewRequestSchema>;
export type WorkRequest = z.infer<typeof WorkRequestSchema>;
