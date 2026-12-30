// One shape for tickets and one for contacts, whichever system they come from,
// with a mapping per source. The terminal chat loads this outside Next.js, so
// it imports neither `server-only` nor `@/lib/config`, and functions that need
// the database take it as a parameter.
import { z } from "zod";

import type { Document } from "./document-model";
import type { WorkRequest } from "./request-model";
import { applyRules, type Change } from "./rules";
import type { Query } from "./tools";

export type Ticket = {
  /** "source#key", such as "github#164". */
  id: string;
  source: "github" | "workbot";
  /** The record's own id in its source: an issue's number, a request's id. */
  key: string;
  title: string;
  body: string;
  state: "open" | "closed";
  assignee: string | null;
  /** One of the customer's teams, or null when nobody has routed it. */
  team: string | null;
  labels: string[];
  /** A URL, or a path in the app for WorkBot's own requests. */
  link: string;
  /** ISO 8601, on the source's clock. */
  updatedAt: string;
  /** The record as the source gave it, with the fields this shape leaves out. */
  raw: unknown;
  /** What the rules changed. */
  applied: Change[];
};

export type Contact = {
  /** "source#key", so a login and a sender never merge. */
  id: string;
  source: "github" | "document";
  name: string | null;
  email: string | null;
  phone: string | null;
  company: string | null;
  raw: unknown;
  applied: Change[];
};

// --- Tickets ----------------------------------------------------------------

/**
 * A GitHub issue, as GitHub's server lists it or as a webhook delivers it. The
 * list leaves out empty fields, names its labels, writes the state in capitals
 * and has no link. A delivery sends empty lists and whole objects.
 */
export const IssueSchema = z.looseObject({
  number: z.number().int(),
  title: z.string(),
  body: z.string().nullish(),
  state: z.string(),
  assignees: z
    .array(z.union([z.string(), z.looseObject({ login: z.string() })]))
    .nullish(),
  labels: z
    .array(z.union([z.string(), z.looseObject({ name: z.string() })]))
    .nullish(),
  html_url: z.string().nullish(),
  updated_at: z.iso.datetime({ offset: true }),
});

export type Issue = z.infer<typeof IssueSchema>;

/** A GitHub issue as a ticket. `repo` is "owner/name". */
export function fromIssue(repo: string, issue: Issue): Ticket {
  const key = String(issue.number);
  const assignee = issue.assignees?.[0];
  return {
    id: `github#${key}`,
    source: "github",
    key,
    title: issue.title,
    body: issue.body ?? "",
    state: issue.state.toLowerCase() === "closed" ? "closed" : "open",
    assignee:
      (typeof assignee === "object" ? assignee.login : assignee) ?? null,
    team: null,
    labels: (issue.labels ?? []).map((label) =>
      typeof label === "object" ? label.name : label,
    ),
    link: issue.html_url ?? `https://github.com/${repo}/issues/${key}`,
    updatedAt: issue.updated_at,
    raw: issue,
    applied: [],
  };
}

/** A work request as a ticket. It has its team already, so no rule routes it. */
export function fromRequest(request: WorkRequest): Ticket {
  return {
    id: `workbot#${request.id}`,
    source: "workbot",
    key: request.id,
    title: request.title,
    body: request.details,
    state: request.status === "done" ? "closed" : "open",
    assignee: null,
    team: request.team,
    labels: [],
    link: `/requests/${request.id}`,
    // A request doesn't record when it changed. The upsert takes a version of
    // the same age, so a new status still arrives.
    updatedAt: request.createdAt,
    raw: request,
    applied: [],
  };
}

/**
 * Applies the rules and stores the tickets, which must have different ids, in
 * one statement. A version older than the row's is dropped. Returns the ids
 * that were stored.
 */
export async function upsertTickets(
  db: Query,
  tickets: readonly Ticket[],
): Promise<string[]> {
  if (tickets.length === 0) return [];
  const rows = tickets.map((ticket) => {
    const { record, applied } = applyRules("ticket", ticket);
    return { ...record, applied };
  });
  // The array itself: both drivers serialize a value bound to jsonb, so a JSON
  // string would be encoded twice.
  const stored = await db<{ id: string }>(
    `insert into tickets (id, source, key, title, body, state, assignee, team,
       labels, link, updated_at, raw, applied)
     select id, source, key, title, body, state, assignee, team, labels, link,
       "updatedAt", raw, applied
     from jsonb_to_recordset($1::jsonb) as given (id text, source text,
       key text, title text, body text, state text, assignee text, team text,
       labels jsonb, link text, "updatedAt" timestamptz, raw jsonb,
       applied jsonb)
     on conflict (tenant, id) do update set
       title = excluded.title, body = excluded.body, state = excluded.state,
       assignee = excluded.assignee, team = excluded.team,
       labels = excluded.labels, link = excluded.link,
       updated_at = excluded.updated_at, raw = excluded.raw,
       applied = excluded.applied
     where excluded.updated_at >= tickets.updated_at
     returning id`,
    [rows],
  );
  return stored.map(({ id }) => id);
}

/** Stores one ticket. False when the row is newer, and stays as it is. */
export async function upsertTicket(
  db: Query,
  ticket: Ticket,
): Promise<boolean> {
  return (await upsertTickets(db, [ticket])).length > 0;
}

// --- Contacts ---------------------------------------------------------------

/** A person on a GitHub issue. GitHub gives no more than the login. */
export function fromLogin(login: string): Contact {
  return {
    // GitHub's logins ignore case.
    id: `github#${login.toLowerCase()}`,
    source: "github",
    name: login,
    email: null,
    phone: null,
    company: null,
    raw: { login },
    applied: [],
  };
}

const ADDRESS = /[^\s<>()[\]"',;:]+@[^\s<>()[\]"',;:]+\.[^\s<>()[\]"',;:]+/;

const tidy = (text: string | null | undefined) =>
  text?.replace(/\s+/g, " ").trim() || null;

/** `Dana Whitlock <dana@example.com>` as a name and an address. */
function sender(from: string | null) {
  const email = from?.match(ADDRESS)?.[0] ?? null;
  const name = email ? from!.replace(email, " ") : from;
  return {
    name: tidy(name?.replace(/[<>()"[\]]|mailto:/gi, " ")),
    email,
  };
}

/**
 * Who a document comes from: an invoice's vendor, an email's sender or a
 * letter's writer. Nobody for a job posting, or when the document names nobody.
 */
export function fromDocument(document: Document): Contact | undefined {
  let who: Pick<Contact, "name" | "email" | "phone" | "company">;
  let raw: unknown;
  switch (document.type) {
    case "invoice": {
      const { vendor, vendorEmail, vendorPhone } = document.data;
      const name = tidy(vendor);
      who = {
        name,
        email: sender(vendorEmail).email,
        phone: tidy(vendorPhone),
        company: name,
      };
      raw = { type: document.type, vendor, vendorEmail, vendorPhone };
      break;
    }
    case "email":
    case "letter": {
      const { from } = document.data;
      who = { ...sender(from), phone: null, company: null };
      raw = { type: document.type, from };
      break;
    }
    case "job":
      return undefined;
  }
  const email = who.email?.toLowerCase() ?? null;
  const key = email ?? who.name?.toLowerCase();
  if (!key) return undefined;
  return {
    id: `document#${key}`,
    source: "document",
    ...who,
    email,
    raw,
    applied: [],
  };
}

/**
 * Applies the rules and stores the contact. A new sighting fills the fields the
 * row lacks and changes no other, and the row's `applied` gains only the
 * changes to the fields it took.
 */
export async function upsertContact(
  db: Query,
  contact: Contact,
): Promise<void> {
  const { record, applied } = applyRules("contact", contact);
  const { id, source, name, email, phone, company, raw } = record;
  await db(
    `insert into contacts (id, source, name, email, phone, company, raw, applied)
     values ($1, $2, $3, $4, $5, $6, $7::jsonb, $8::jsonb)
     on conflict (tenant, id) do update set
       name = coalesce(contacts.name, excluded.name),
       email = coalesce(contacts.email, excluded.email),
       phone = coalesce(contacts.phone, excluded.phone),
       company = coalesce(contacts.company, excluded.company),
       applied = contacts.applied || coalesce((
         select jsonb_agg(change)
         from jsonb_array_elements(excluded.applied) as change
         where to_jsonb(contacts) ->> (change ->> 'field') is null
       ), '[]')`,
    [id, source, name, email, phone, company, raw, applied],
  );
}
