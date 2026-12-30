import "server-only";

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

// The steps of a sync, for the workflow (src/inngest/sync.ts) and the buttons
// on /admin/tickets.

/**
 * Brings the issues that changed, or with `full` compares every one. Without a
 * ticketing system it does nothing.
 */
export async function pullIssues(options?: { full?: boolean }) {
  const { github } = config;
  if (!githubEnabled(github)) return { skipped: "not configured" };
  return withMcp(githubConnect(github), (mcp) =>
    pullTickets(query, mcp, github.repo, options),
  );
}

/** Maps every request to a ticket. Returns how many. */
export async function syncRequests(): Promise<number> {
  const requests = await listRequests();
  await upsertTickets(query, requests.map(fromRequest));
  return requests.length;
}

/**
 * Stores the people on issues and those who sent a document. Returns how many.
 * Run it after the issues, because it reads who they are assigned to.
 */
export async function syncContacts(): Promise<number> {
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
