import { PGlite } from "@electric-sql/pglite";
import { vector } from "@electric-sql/pglite-pgvector";
import { beforeAll, expect, test } from "vitest";

import type { Document } from "../document-model";
import { SCHEMA } from "../schema";
import type { Query } from "../tools";
import { fromDocument, fromLogin, upsertContact } from "../unified";
import { findContactTool } from "./contacts";

const invoice: Document = {
  type: "invoice",
  data: {
    vendor: "Larkmoor Racking",
    vendorEmail: "accounts@larkmoor-racking.example",
    vendorPhone: "(555) 010-0142",
    number: "LR-208",
    date: "2026-12-10",
    dueDate: "2027-01-09",
    currency: "USD",
    lines: [],
    subtotal: null,
    tax: null,
    total: 7420,
    terms: "Net 30",
  },
};

const letter = (from: string): Document => ({
  type: "letter",
  data: {
    from,
    to: null,
    date: null,
    subject: null,
    summary: "Made up.",
    fields: [],
    requested: [],
  },
});

// An in-memory database running the real schema.
let query: Query;
const find = (who: string) => findContactTool(query).run({ who });

beforeAll(async () => {
  const pg = new PGlite("memory://", { extensions: { vector } });
  for (const statement of SCHEMA) {
    await pg.query(statement);
  }
  query = async <T extends Record<string, unknown>>(
    text: string,
    params: unknown[] = [],
  ) => (await pg.query<T>(text, params)).rows;

  const contacts = [
    fromDocument(invoice)!,
    fromDocument(letter("Ana Reyes <ana@brightline-retail.example>"))!,
    { ...fromLogin("jo-field"), phone: "020 7946 0142" },
  ];
  for (const contact of contacts) await upsertContact(query, contact);
});

test.each(["(555) 010-0142", "555 010 0142", "+1 555.010.0142", "15550100142"])(
  "finds the vendor by its phone typed as %s",
  async (typed) => {
    const result = await find(typed);
    expect(result).toContain("Larkmoor Racking; company: Larkmoor Racking");
    expect(result).toContain("phone: +15550100142");
    expect(result.split("\n")).toHaveLength(2);
  },
);

test("finds a number whose country isn't known by its digits", async () => {
  expect(await find("(020) 7946-0142")).toContain("jo-field");
});

test("finds by name, email or company, and says when the company is derived", async () => {
  for (const who of ["ana reyes", "ana@brightline-retail.example"]) {
    expect(await find(who)).toContain(
      "Ana Reyes; company: Brightline Retail (from the email's domain)",
    );
  }
  expect(await find("larkmoor")).not.toContain("domain");
});

test("finds nobody for another number, and takes % as a character", async () => {
  expect(await find("555 010 0199")).toBe('No contact matches "555 010 0199".');
  expect(await find("%")).toBe('No contact matches "%".');
});
