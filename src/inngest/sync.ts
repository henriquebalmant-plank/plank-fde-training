import "server-only";

import { cron } from "inngest";

import { inngest } from "@/inngest/client";
import {
  ticketsReconcileRequested,
  ticketsSyncRequested,
} from "@/inngest/events";
import { pullIssues, syncContacts, syncRequests } from "@/lib/sync";

/**
 * Every 15 minutes, or when someone asks: brings the tickets and the contacts
 * up to date. Issues come from the ticketing system, so only the changed ones
 * are pulled. Requests and documents are WorkBot's own rows, so all of them are
 * mapped each time.
 *
 * Without a ticketing system the first step does nothing. The engine stores
 * what a step returns, so the steps return only counts.
 */
export const sync = inngest.createFunction(
  { id: "sync", triggers: [cron("*/15 * * * *"), ticketsSyncRequested] },
  async ({ step }) => {
    const issues = await step.run("issues", () => pullIssues());
    const requests = await step.run("requests", syncRequests);
    const contacts = await step.run("contacts", syncContacts);
    return { issues, requests, contacts };
  },
);

/**
 * Every night, or when someone asks: compares the whole copy with the ticketing
 * system, and mends and logs what the pulls and the webhook didn't bring. It
 * starts between two syncs, so the two don't run at the same time.
 */
export const reconcile = inngest.createFunction(
  { id: "reconcile", triggers: [cron("5 3 * * *"), ticketsReconcileRequested] },
  async ({ step }) => ({
    issues: await step.run("issues", () => pullIssues({ full: true })),
  }),
);
