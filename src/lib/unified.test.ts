import { PGlite } from "@electric-sql/pglite";
import { vector } from "@electric-sql/pglite-pgvector";
import { beforeEach, describe, expect, test } from "vitest";

import { query } from "./db";
import { storedSchemas, type Document } from "./document-model";
import type { WorkRequest } from "./request-model";
import { SCHEMA } from "./schema";
import { listTickets } from "./tickets";
import {
  fromDocument,
  fromIssue,
  fromLogin,
  fromRequest,
  IssueSchema,
  upsertContact,
  upsertTicket,
  upsertTickets,
  type Contact,
} from "./unified";

/** An issue as GitHub's server lists it: empty fields are left out. */
const listed = {
  number: 164,
  title: "Light out in bay 4",
  state: "CLOSED",
  labels: ["facilities"],
  updated_at: "2026-12-01T09:00:00Z",
};

/** The same issue as a webhook delivers it. */
const delivered = {
  ...listed,
  id: 9164,
  body: null,
  state: "closed",
  labels: [{ id: 1, name: "facilities", color: "ededed" }],
  assignees: [],
  html_url: "https://github.com/acme/desk/issues/164",
};

const issue = (raw: unknown) => fromIssue("acme/desk", IssueSchema.parse(raw));

describe("fromIssue", () => {
  test("gives the same ticket for an issue listed or delivered", () => {
    const { raw, ...ticket } = issue(listed);
    const { raw: whole, ...other } = issue(delivered);

    expect(ticket).toEqual(other);
    expect(ticket).toEqual({
      id: "github#164",
      source: "github",
      key: "164",
      title: "Light out in bay 4",
      body: "",
      state: "closed",
      assignee: null,
      team: null,
      labels: ["facilities"],
      link: "https://github.com/acme/desk/issues/164",
      updatedAt: "2026-12-01T09:00:00Z",
      applied: [],
    });
    // Each keeps its source's own record, unknown fields too.
    expect(raw).toEqual(listed);
    expect(whole).toEqual(delivered);
  });

  test("reads an assignee as a login or as a person", () => {
    expect(issue({ ...listed, assignees: ["sam"] }).assignee).toBe("sam");
    expect(
      issue({ ...listed, assignees: [{ id: 7, login: "sam" }] }).assignee,
    ).toBe("sam");
  });
});

test("a request is a ticket with its team", () => {
  const request: WorkRequest = {
    id: "0b7f7b0e-6f0c-4a5e-9f3a-0f4f0a4c1a11",
    title: "Fix the badge reader",
    details: "The one at the side door.",
    team: "operations",
    priority: "high",
    status: "in_progress",
    createdAt: "2026-12-01T09:00:00.000Z",
  };
  expect(fromRequest(request)).toMatchObject({
    id: `workbot#${request.id}`,
    source: "workbot",
    body: "The one at the side door.",
    state: "open",
    team: "operations",
    link: `/requests/${request.id}`,
    raw: request,
  });
  expect(fromRequest({ ...request, status: "done" }).state).toBe("closed");
});

const invoice = (data: Record<string, unknown> = {}): Document => ({
  type: "invoice",
  data: storedSchemas.invoice.parse({
    vendor: "Acme Supplies Co.",
    number: null,
    date: null,
    dueDate: null,
    currency: null,
    lines: [],
    subtotal: null,
    tax: null,
    total: null,
    terms: null,
    ...data,
  }),
});

const email = (from: string | null): Document => ({
  type: "email",
  data: {
    from,
    to: null,
    subject: null,
    intent: "question",
    actions: [],
    urgency: "medium",
  },
});

const letter = (from: string | null): Document => ({
  type: "letter",
  data: {
    from,
    to: null,
    date: null,
    subject: null,
    summary: "",
    fields: [],
    requested: [],
  },
});

const job: Document = {
  type: "job",
  data: {
    title: "Welder",
    company: "Larkfield Logistics",
    location: null,
    salary: null,
    requirements: [],
    responsibilities: [],
    workplace: null,
  },
};

describe("fromDocument", () => {
  test("an invoice gives its vendor, keyed by the email in lower case", () => {
    const contact = fromDocument(
      invoice({
        vendorEmail: "Billing@Acme.example",
        vendorPhone: "(555) 010-4477",
      }),
    );
    expect(contact).toMatchObject({
      id: "document#billing@acme.example",
      name: "Acme Supplies Co.",
      email: "billing@acme.example",
      phone: "(555) 010-4477",
      company: "Acme Supplies Co.",
    });
  });

  test("an invoice stored before the vendor's email and phone still maps", () => {
    expect(fromDocument(invoice())).toMatchObject({
      id: "document#acme supplies co.",
      email: null,
      phone: null,
    });
  });

  test.each([
    ["Dana Whitlock <Dana@acme.example>", "Dana Whitlock", "dana@acme.example"],
    [
      '"Whitlock, Dana" <dana@acme.example>',
      "Whitlock, Dana",
      "dana@acme.example",
    ],
    ["dana@acme.example", null, "dana@acme.example"],
    ["Dana  Whitlock", "Dana Whitlock", null],
  ])("an email from %s", (from, name, address) => {
    expect(fromDocument(email(from))).toMatchObject({ name, email: address });
  });

  test("a letter gives its writer", () => {
    expect(fromDocument(letter("Verdant Ridge"))).toMatchObject({
      id: "document#verdant ridge",
      name: "Verdant Ridge",
    });
  });

  test("a job posting, or a document from nobody, gives no contact", () => {
    expect(fromDocument(job)).toBeUndefined();
    expect(fromDocument(email(null))).toBeUndefined();
    expect(fromDocument(letter(" "))).toBeUndefined();
  });
});

describe("upsertTicket", () => {
  beforeEach(() => query("delete from tickets"));

  test("an issue listed and then delivered is one row", async () => {
    expect(await upsertTicket(query, issue(listed))).toBe(true);
    expect(await upsertTicket(query, issue(delivered))).toBe(true);

    const [row, ...rest] = await query("select id, raw from tickets");
    expect(rest).toEqual([]);
    expect(row).toEqual({ id: "github#164", raw: delivered });
  });

  test("drops a version older than the row's", async () => {
    await upsertTicket(query, issue(listed));
    const older = {
      ...listed,
      title: "Old",
      updated_at: "2026-11-30T09:00:00Z",
    };

    expect(await upsertTicket(query, issue(older))).toBe(false);

    const [{ title }] = await listTickets(query);
    expect(title).toBe("Light out in bay 4");
  });

  test("the row carries its team and the rule that set it", async () => {
    const titled = (title: string) => issue({ ...listed, title });
    const row = async () =>
      (await query("select team, applied from tickets"))[0];

    await upsertTicket(query, titled("Invoice 4471 is wrong"));
    expect(await row()).toEqual({
      team: "finance",
      applied: [
        { rule: "ticket-finance", field: "team", from: null, to: "finance" },
      ],
    });

    await upsertTicket(query, titled("Something else"));
    expect(await row()).toEqual({ team: null, applied: [] });
  });

  test("says which of several were stored", async () => {
    await upsertTicket(query, issue(listed));
    const older = { ...listed, updated_at: "2026-11-30T09:00:00Z" };

    expect(
      await upsertTickets(query, [
        issue(older),
        issue({ ...listed, number: 9 }),
      ]),
    ).toEqual(["github#9"]);
    expect(await upsertTickets(query, [])).toEqual([]);
  });
});

describe("upsertContact", () => {
  beforeEach(() => query("delete from contacts"));

  const contacts = () =>
    query("select id, name, email, phone, company, applied from contacts");
  const dana = fromDocument(email("Dana Whitlock <dana@acme.example>"))!;

  test("a contact seen twice is one row, and the second fills the gaps", async () => {
    const vendor = invoice({
      vendorEmail: "dana@acme.example",
      vendorPhone: "555 010 4477",
    });
    await upsertContact(query, dana);
    await upsertContact(query, fromDocument(vendor)!);

    expect(await contacts()).toEqual([
      {
        id: "document#dana@acme.example",
        name: "Dana Whitlock",
        email: "dana@acme.example",
        phone: "+15550104477",
        // From the first sighting's email address, so the vendor's own name
        // for itself comes too late.
        company: "Acme",
        applied: [
          {
            rule: "contact-company",
            field: "company",
            from: null,
            to: "Acme",
          },
          {
            rule: "contact-phone",
            field: "phone",
            from: "555 010 4477",
            to: "+15550104477",
          },
        ],
      },
    ]);
  });

  test("a login and a sender with the same key stay apart", async () => {
    await upsertContact(query, fromLogin("Dana"));
    await upsertContact(query, fromLogin("dana"));
    await upsertContact(query, fromDocument(letter("Dana"))!);

    const ids = (await contacts()).map(({ id }) => id);
    expect(ids.sort()).toEqual(["document#dana", "github#dana"]);
  });

  test("applied is stored as a list", async () => {
    const contact: Contact = { ...dana, company: "Acme" };
    await upsertContact(query, contact);
    await upsertContact(query, contact);
    expect(
      await query("select jsonb_typeof(applied) as t from contacts"),
    ).toEqual([{ t: "array" }]);
  });
});

describe("the migration of Day 27's tickets", () => {
  test("moves the last repository's rows under github, once", async () => {
    const pg = new PGlite("memory://", { extensions: { vector } });
    const split = SCHEMA.findIndex((sql) =>
      sql.includes("add column if not exists key"),
    );
    for (const sql of SCHEMA.slice(0, split)) await pg.query(sql);
    for (const [repo, number, day] of [
      ["acme/desk", 1, 1],
      ["acme/desk", 2, 2],
      ["acme/old", 1, 3],
    ]) {
      await pg.query(
        `insert into tickets (id, source, number, title, body, state, link, updated_at)
         values ($1, $2, $3, 'T', '', 'open', $1, $4)`,
        [`${repo}#${number}`, `github:${repo}`, number, `2026-12-0${day}`],
      );
    }
    await pg.query(
      `insert into syncs (source, count, pulled_at) values
        ('github:acme/old', 1, '2026-12-01'), ('github:acme/desk', 2, '2026-12-02')`,
    );

    // Twice, as on every connection.
    for (const sql of SCHEMA.slice(split)) await pg.query(sql);
    for (const sql of SCHEMA) await pg.query(sql);

    const { rows } = await pg.query(
      "select id, source, key, link from tickets order by id",
    );
    expect(rows).toEqual([
      { id: "github#1", source: "github", key: "1", link: "acme/desk#1" },
      { id: "github#2", source: "github", key: "2", link: "acme/desk#2" },
    ]);
    const syncs = await pg.query("select source, count from syncs");
    expect(syncs.rows).toEqual([{ source: "github", count: 2 }]);
    await pg.close();
    // A second database takes a few seconds on a busy machine.
  }, 30_000);
});
