import "server-only";

import { io } from "next/cache";
import { z } from "zod";

import { query } from "@/lib/db";
import { type Team } from "@/lib/request-model";
import { TEAMS } from "@/lib/teams";

// The outbox. WorkBot sends no email or chat message yet: it stores each one
// here, and the inbox page lists them.

/**
 * The person who uploaded a document, the people who review, the people who
 * run WorkBot, or a team.
 */
export type Recipient = "uploader" | "reviewers" | "ops" | Team;

const NotificationSchema = z.object({
  id: z.string(),
  recipient: z.enum(["uploader", "reviewers", "ops", ...TEAMS]),
  message: z.string(),
  link: z.string(),
  createdAt: z.date(),
});

export type Notification = {
  id: string;
  recipient: Recipient;
  message: string;
  /** A path in the app, such as /admin/inbox. */
  link: string;
  createdAt: Date;
};

/** Stores a message for a recipient, with the page it is about. */
export async function notify(
  recipient: Recipient,
  message: string,
  link: string,
): Promise<void> {
  await query(
    "insert into notifications (recipient, message, link) values ($1, $2, $3)",
    [recipient, message, link],
  );
}

/** The newest notifications, newest first. */
export async function listNotifications(limit = 50): Promise<Notification[]> {
  // Request-time data, so messages stay out of the prerendered shell.
  await io();
  const rows = await query(
    `select id::text as id, recipient, message, link,
       created_at as "createdAt"
     from notifications
     order by created_at desc, notifications.id desc
     limit $1`,
    [limit],
  );
  return rows.map((row) => NotificationSchema.parse(row));
}
