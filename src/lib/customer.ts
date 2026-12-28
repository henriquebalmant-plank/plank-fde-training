// The customer: content/customer.json, parsed when this file loads, so a bad
// file fails at startup. Everything that differs between customers is there,
// and the code reads it from here. Client Components load this file through
// request-model.ts: put nothing private in the JSON and no disk code here. The
// terminal scripts (cli/) load it as plain Node, so its imports are relative.
import { z } from "zod";

import file from "../../content/customer.json";
import { SECTIONS, type Section } from "./sections";

export type Customer = {
  /** The description finishes "an employee of", such as "a company that ...". */
  company: { name: string; description: string };
  /** What the assistant calls itself. */
  assistant: string;
  teams: {
    id: string;
    label: string;
    /** What employees ask the team about; without it the chat never names it. */
    asks?: string;
    /** What triage files with the team, one rule per line. */
    files: string[];
  }[];
  /** The team that gets each kind of document. */
  filing: Record<"invoice" | "email" | "letter" | "job", string>;
  /** The knowledge base's sections that a customer may read. */
  customerSections: Section[];
};

const text = z.string().trim().min(1);

// Strict, so a misspelled optional key fails instead of being dropped.
export const CustomerSchema: z.ZodType<Customer> = z
  .strictObject({
    company: z.strictObject({ name: text, description: text }),
    assistant: text,
    teams: z
      .array(
        z.strictObject({
          id: z.string().regex(/^[a-z]+$/, "Use only the letters a to z."),
          label: text,
          asks: text.optional(),
          files: z.array(text).min(1),
        }),
      )
      .min(1),
    filing: z.strictObject({
      invoice: z.string(),
      email: z.string(),
      letter: z.string(),
      job: z.string(),
    }),
    customerSections: z.array(z.enum(SECTIONS)).min(1),
  })
  .superRefine(({ teams, filing }, context) => {
    const ids = teams.map(({ id }) => id);
    ids.forEach((id, i) => {
      if (ids.indexOf(id) !== i) {
        context.addIssue({
          code: "custom",
          path: ["teams", i, "id"],
          message: `There is already a team "${id}".`,
        });
      }
    });
    for (const [kind, team] of Object.entries(filing)) {
      if (!ids.includes(team)) {
        context.addIssue({
          code: "custom",
          path: ["filing", kind],
          message: `There is no team "${team}".`,
        });
      }
    }
  });

export const customer: Customer = CustomerSchema.parse(file);

/** The teams' ids as a phrase: "engineering, design and people". */
export function teamList(teams: Customer["teams"]): string {
  const ids = teams.map(({ id }) => id);
  return ids.length < 2
    ? ids.join("")
    : `${ids.slice(0, -1).join(", ")} and ${ids.at(-1)}`;
}
