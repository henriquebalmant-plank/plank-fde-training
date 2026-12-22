// Files documents as work requests. Loaded by terminal scripts as plain Node,
// so it imports neither `server-only` nor `@/lib/config`; what needs the
// database is in documents-store.ts.
import type { LanguageModel } from "ai";
import { z } from "zod";

import type { Document, DocumentType } from "./document-model";
import { extract, type Source } from "./extract";
import { NewRequestSchema, type NewRequest } from "./request-model";

/** NewRequestSchema's limits. The full record stays on the document. */
const TITLE_CHARS = 120;
const DETAILS_CHARS = 2_000;

const oneLine = (text: string) => text.replace(/\s+/g, " ").trim();

/** The text cut to `max` characters, with an ellipsis when it was longer. */
function shorten(text: string, max: number): string {
  if (text.length <= max) return text;
  const cut = text.slice(0, max - 1);
  // Don't end on half of a surrogate pair.
  return `${cut.replace(/[\ud800-\udbff]$/, "").trimEnd()}…`;
}

/** 1551.35 in USD as "USD 1,551.35". */
function money(value: number | null, currency: string | null): string | null {
  if (value === null) return null;
  const number = value.toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  return currency?.trim() ? `${currency.trim()} ${number}` : number;
}

/** "Label: value", or nothing when the document doesn't state the value. */
function line(label: string, value: string | null): string[] {
  const text = oneLine(value ?? "");
  return text ? [`${label}: ${text}`] : [];
}

/** A label with one "- item" line each, or nothing for an empty list. */
function list(label: string, items: string[]): string[] {
  const lines = items.map(oneLine).filter(Boolean);
  return lines.length > 0
    ? [`${label}:`, ...lines.map((item) => `- ${item}`)]
    : [];
}

/** The parts the document states, joined with spaces. */
const words = (...parts: (string | null)[]) =>
  parts
    .map((part) => oneLine(part ?? ""))
    .filter(Boolean)
    .join(" ");

/** The title, team, priority and details before they are cut to length. */
function draft(document: Document): Omit<NewRequest, "details"> & {
  details: string[];
} {
  switch (document.type) {
    case "invoice": {
      const { data } = document;
      const total = money(data.total, data.currency);
      const name = words("Pay", data.vendor, "invoice", data.number);
      return {
        title: total ? `${name}, ${total}` : name,
        team: "finance",
        priority: "medium",
        details: [
          `Invoice from ${oneLine(data.vendor) || "an unnamed vendor"}`,
          ...line("Number", data.number),
          ...line("Date", data.date),
          ...line("Due", data.dueDate),
          ...line("Terms", data.terms),
          ...line("Subtotal", money(data.subtotal, data.currency)),
          ...line("Tax", money(data.tax, data.currency)),
          ...line("Total", total),
          ...list(
            "Lines",
            data.lines.map((item) => {
              const amount = money(item.amount, data.currency);
              return amount
                ? `${item.description}, ${amount}`
                : item.description;
            }),
          ),
        ],
      };
    }
    // WorkBot has no support team: operations owns customer orders, so
    // complaints and questions go there with everything else.
    case "email": {
      const { data } = document;
      return {
        title:
          words(data.subject) ||
          (words(data.from) ? words("Email from", data.from) : "Email"),
        team: "operations",
        priority: data.urgency,
        details: [
          `Email, read as: ${data.intent}`,
          ...line("From", data.from),
          ...line("To", data.to),
          ...line("Subject", data.subject),
          ...list("Asks for", data.actions),
        ],
      };
    }
    case "letter": {
      const { data } = document;
      return {
        title:
          words(data.subject) ||
          (words(data.from) ? words("Letter from", data.from) : "Letter"),
        team: "operations",
        priority: "medium",
        details: [
          oneLine(data.summary) || "Letter or form",
          ...line("From", data.from),
          ...line("To", data.to),
          ...line("Date", data.date),
          ...list("Asks for", data.requested),
          ...list(
            "Fields",
            data.fields.map((field) => `${field.name}: ${field.value}`),
          ),
        ],
      };
    }
    case "job": {
      const { data } = document;
      const { salary } = data;
      const pay = [
        ...new Set([
          money(salary?.min ?? null, salary?.currency ?? null),
          money(salary?.max ?? null, salary?.currency ?? null),
        ]),
      ]
        .filter((value) => value !== null)
        .join(" to ");
      return {
        title: words(
          "Job posting:",
          data.title,
          words(data.company) ? `at ${data.company}` : null,
        ),
        team: "operations",
        priority: "medium",
        details: [
          `Job posting for ${oneLine(data.title) || "an unnamed role"}`,
          ...line("Company", data.company),
          ...line("Location", data.location),
          ...line("Workplace", data.workplace),
          ...line("Pay", pay && salary ? `${pay} per ${salary.period}` : null),
          ...list("Requirements", data.requirements),
          ...list("Responsibilities", data.responsibilities),
        ],
      };
    }
  }
}

/**
 * The work request a document files: invoices go to finance and everything
 * else to operations, and an email's urgency becomes the priority. The title
 * and the details are shortened to what a request holds.
 */
export function toRequest(document: Document): NewRequest {
  const { title, details, ...rest } = draft(document);
  return NewRequestSchema.parse({
    ...rest,
    title: shorten(title, TITLE_CHARS),
    details: shorten(details.join("\n"), DETAILS_CHARS),
  });
}

const KINDS = [
  "invoice",
  "email",
  "letter",
  "job",
] as const satisfies readonly DocumentType[];

/** One field, so the first pass over a document stays cheap. */
const Kind = z.object({
  type: z
    .enum(KINDS)
    .describe(
      [
        "The kind of document:",
        "- invoice: an invoice, bill or receipt, which charges for goods or services.",
        "- email: an email message, with its sender and subject. It is an email whatever it is about.",
        "- letter: a letter, a filled-in form, or any document that fits none of the others.",
        "- job: a job posting, which describes an open position.",
      ].join("\n"),
    ),
});

/** Which of the 4 kinds a document is, so its schema can be picked. */
export async function classify(
  source: Source,
  model: LanguageModel,
): Promise<DocumentType> {
  const { data } = await extract(source, Kind, model);
  return data.type;
}
