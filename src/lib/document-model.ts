// The records WorkBot reads out of documents, one Zod schema per kind. The
// model fills them in, so every field says what belongs in it. Loaded by
// terminal scripts as plain Node, so it imports neither `server-only` nor
// `@/lib/config`.
import { z } from "zod";

import { PRIORITIES } from "./request-model";

/**
 * A day as YYYY-MM-DD. The check is a refinement, which JSON Schema leaves
 * out: the model reads the format in the description, and a date in any other
 * format fails validation.
 */
const day = (what: string) =>
  z
    .string()
    .refine(
      (value) => z.iso.date().safeParse(value).success,
      "Write the date as YYYY-MM-DD, or null when the document gives no full date.",
    )
    .nullable()
    .describe(
      `${what}, as YYYY-MM-DD, whatever format the document uses. Null when it gives no full date`,
    );

/** Text the document may not state. */
const text = (what: string) =>
  z.string().nullable().describe(`${what}. Null when the document has none`);

/** A number the document may not state. */
const amount = (what: string) =>
  z
    .number()
    .nullable()
    .describe(
      `${what}, as a plain number: 1551.35 for "$1,551.35" or "1.551,35 €". Null when the document doesn't state it; never work it out`,
    );

const currency = z
  .string()
  .nullable()
  .describe(
    'The three-letter ISO 4217 code of the amounts, such as "USD", "EUR" or "GBP". Null when nothing shows the currency',
  );

export const Invoice = z.object({
  vendor: z
    .string()
    .describe(
      "The company or person who issued the invoice and is paid, not the customer",
    ),
  vendorEmail: text("The vendor's email address, as written"),
  vendorPhone: text("The vendor's phone number, as written"),
  number: text("The invoice or receipt number, exactly as written"),
  date: day("The day the invoice was issued"),
  dueDate: day("The day payment is due"),
  currency,
  lines: z
    .array(
      z.object({
        description: z.string().describe("The item or service, as written"),
        quantity: amount("How many units, or hours"),
        unitPrice: amount("The price of one unit"),
        amount: amount("The line's total"),
      }),
    )
    .describe(
      "Each item or service charged, in order. Leave out the subtotal, tax and total rows",
    ),
  subtotal: amount("The sum before tax"),
  tax: amount("The tax or VAT charged, as an amount and not a rate"),
  total: amount("The full amount of the invoice, tax included"),
  terms: text('The payment terms, as written, such as "Net 30"'),
});

export const Email = z.object({
  from: text("The sender's name and address, as written"),
  to: text("The recipients' names and addresses, as written"),
  subject: text("The subject line, as written"),
  intent: z
    .enum(["complaint", "question", "request", "reminder", "information"])
    .describe(
      [
        "Why the sender wrote. Take the first that fits:",
        "- complaint: something went wrong for the sender, such as damaged goods, a late delivery, a wrong charge or poor service. It is a complaint even when the email also asks for a fix, a replacement or a refund.",
        "- reminder: follows up on something already asked for, agreed or due, such as an overdue payment.",
        "- request: asks someone to do, send or approve something, and nothing went wrong.",
        "- question: only wants an answer or an explanation.",
        "- information: tells the reader something and needs nothing back.",
      ].join("\n"),
    ),
  actions: z
    .array(z.string())
    .describe(
      "Each thing the email asks the reader to do, one short sentence each. Empty when it asks for nothing",
    ),
  urgency: z
    .enum(PRIORITIES)
    .describe(
      [
        "How soon it needs work, judged by its effect and not by the tone:",
        "- urgent: a safety or security risk, or work fully stopped now with no workaround.",
        "- high: something went wrong that holds up work or a customer, or a deadline falls within two days.",
        "- medium: a normal request or question. Use it when the email doesn't say.",
        "- low: for information only, or something that can wait weeks.",
      ].join("\n"),
    ),
});

export const Letter = z.object({
  from: text(
    "The person or organisation who wrote the letter or filled the form",
  ),
  to: text("The person or organisation it is addressed to"),
  date: day("The date on the letter or form"),
  subject: text("The subject line of the letter, or the title of the form"),
  summary: z
    .string()
    .describe(
      "What the letter or form says, in one to three sentences, with its names, dates and amounts",
    ),
  fields: z
    .array(
      z.object({
        name: z.string().describe("The field's label, as printed"),
        value: z
          .string()
          .describe(
            'What was filled in, as written. "Yes" or "No" for a checkbox',
          ),
      }),
    )
    .describe(
      "Each filled-in field of a form, in order. Leave out blank fields. Empty for a letter without labelled fields",
    ),
  requested: z
    .array(z.string())
    .describe(
      "Each thing the letter or form asks for, one short sentence each. Empty when it asks for nothing",
    ),
});

export const JobPosting = z.object({
  title: z
    .string()
    .describe(
      "The job title in full, as written, with any level or team in it",
    ),
  company: text("The company that is hiring"),
  location: text("The city, region or country of the job, as written"),
  salary: z
    .object({
      min: amount(
        "The lowest pay offered, or the pay when there is one figure",
      ),
      max: amount(
        "The highest pay offered, or the pay when there is one figure",
      ),
      currency,
      period: z
        .enum(["hour", "year"])
        .describe("Whether the pay is per hour or per year"),
    })
    .nullable()
    .describe("The pay. Null when the posting gives no hourly or yearly pay"),
  requirements: z
    .array(z.string())
    .describe(
      "Each skill, qualification or experience asked for, as written. Empty when none is listed",
    ),
  responsibilities: z
    .array(z.string())
    .describe("Each duty of the job, as written. Empty when none is listed"),
  workplace: z
    .enum(["remote", "hybrid", "on-site"])
    .nullable()
    .describe(
      [
        "Where the work happens:",
        "- remote: from anywhere, or from home all the time.",
        "- hybrid: some days at home and some at the workplace.",
        "- on-site: at the workplace every day.",
        "Null when the posting doesn't say.",
      ].join("\n"),
    ),
});

/** The schema of each kind of document. */
export const schemas = {
  invoice: Invoice,
  email: Email,
  letter: Letter,
  job: JobPosting,
};

export type DocumentType = keyof typeof schemas;

/**
 * The schemas for records already stored. Invoices read before Day 28 lack the
 * vendor's email and phone. The model's own schema stays strict, so that it
 * always answers with both.
 */
export const storedSchemas = {
  ...schemas,
  invoice: z.preprocess(
    (record) =>
      typeof record === "object"
        ? { vendorEmail: null, vendorPhone: null, ...record }
        : record,
    Invoice,
  ),
};

export const DOCUMENT_LABELS: Record<DocumentType, string> = {
  invoice: "Invoice",
  email: "Email",
  letter: "Letter or form",
  job: "Job posting",
};

/** The largest file accepted. Vercel stops request bodies at 4.5 MB. */
export const MAX_DOCUMENT_BYTES = 4 * 1024 * 1024;

/** A document that was read: its kind, and the record of that kind. */
export type Document = {
  [K in DocumentType]: { type: K; data: z.infer<(typeof schemas)[K]> };
}[DocumentType];
