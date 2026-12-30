import "server-only";

import { cron } from "inngest";

import { inngest } from "@/inngest/client";
import {
  ticketsReconcileRequested,
  ticketsSyncRequested,
} from "@/inngest/events";
import { config } from "@/lib/config";
import { query } from "@/lib/db";
import { allDocuments } from "@/lib/documents-store";
import { githubConnect, githubEnabled } from "@/lib/github";
import { withMcp } from "@/lib/mcp";
import { listRequests } from "@/lib/requests";
import { pullTickets } from "@/lib/tickets";
import {
  fromDocument,
  fromLogin,
  fromRequest,
  upsertContact,
  upsertTickets,
} from "@/lib/unified";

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
    const issues = await step.run("issues", () => pull());
    const requests = await step.run("requests", syncRequests);
    // After the issues, because it reads who they are assigned to.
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
    issues: await step.run("issues", () => pull({ full: true })),
  }),
);

async function pull(options?: { full?: boolean }) {
  const { github } = config;
  if (!githubEnabled(github)) return { skipped: "not configured" };
  return withMcp(githubConnect(github), (mcp) =>
    pullTickets(query, mcp, github.repo, options),
  );
}

async function syncRequests(): Promise<number> {
  const requests = await listRequests();
  await upsertTickets(query, requests.map(fromRequest));
  return requests.length;
}

/** The people on tickets, and those who sent a document. */
async function syncContacts(): Promise<number> {
  const logins = await query<{ login: string }>(
    `select distinct assignee as login from tickets
     where source = 'github' and assignee is not null`,
  );
  const contacts = [
    ...logins.map(({ login }) => fromLogin(login)),
    // The oldest first, because the first sighting's fields stay.
    ...(await allDocuments()).flatMap((document) => {
      const contact = fromDocument(document);
      return contact ? [contact] : [];
    }),
  ];
  for (const contact of contacts) await upsertContact(query, contact);
  return new Set(contacts.map(({ id }) => id)).size;
}
