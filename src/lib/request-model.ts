import { z } from "zod";

// The shape of a work request: schemas, allowed values and display labels. It
// knows no customer and no storage, so Client Components can import it. The
// schemas for the customer's own teams are in teams.ts, for the server.

export const PRIORITIES = ["low", "medium", "high", "urgent"] as const;
export const STATUSES = ["open", "in_progress", "done"] as const;

/** A team's id. The customer's file says which ones exist. */
export type Team = string;
export type Priority = (typeof PRIORITIES)[number];
export type Status = (typeof STATUSES)[number];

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

const title = z
  .string()
  .overwrite(clean)
  .trim()
  .min(1, "Enter a title.")
  .max(120, "Keep the title under 120 characters.");
const details = z
  .string()
  .overwrite(clean)
  .trim()
  .min(1, "Describe what you need.")
  .max(2000, "Keep the details under 2,000 characters.");
const priority = z.enum(PRIORITIES, "Choose a priority.").default("medium");

/**
 * What a Client Component composes: a request for some team. The API checks
 * that the customer has the team.
 */
export const RequestDraft = z.object({
  title,
  details,
  team: z.string("Choose a team.").trim().min(1, "Choose a team."),
  priority,
});

/** What a Client Component needs to show the teams. */
export type TeamOption = { id: Team; label: string };
export type TeamLabels = Record<Team, string>;

/** The schemas and the labels for these teams. There is at least one. */
export function requestModel(teams: readonly TeamOption[]) {
  const TEAMS = teams.map(({ id }) => id) as [Team, ...Team[]];
  const TEAM_LABELS: TeamLabels = Object.fromEntries(
    teams.map(({ id, label }) => [id, label]),
  );

  /** What someone submits: from the intake form (FormData) or the API (JSON). */
  const NewRequestSchema = z.object({
    title,
    details,
    team: z.enum(TEAMS, "Choose a team."),
    priority,
  });

  /** A stored request: the submission plus what the system adds. */
  const WorkRequestSchema = NewRequestSchema.extend({
    id: z.uuid(),
    status: z.enum(STATUSES),
    createdAt: z.iso.datetime(),
  });

  /**
   * Filters for the requests list, from the URL's search params. An unknown or
   * repeated value becomes undefined, so `?team=legal` shows the unfiltered
   * list instead of an error.
   */
  const RequestFilterSchema = z.object({
    team: z.enum(TEAMS).optional().catch(undefined),
    status: z.enum(STATUSES).optional().catch(undefined),
  });

  return {
    TEAMS,
    TEAM_LABELS,
    NewRequestSchema,
    WorkRequestSchema,
    RequestFilterSchema,
  };
}

type Model = ReturnType<typeof requestModel>;

export type RequestFilter = z.infer<Model["RequestFilterSchema"]>;

/** Input before parsing: priority may be left out. */
export type NewRequestInput = z.input<Model["NewRequestSchema"]>;
export type NewRequest = z.infer<Model["NewRequestSchema"]>;
export type WorkRequest = z.infer<Model["WorkRequestSchema"]>;
