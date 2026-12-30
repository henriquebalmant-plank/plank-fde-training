// The rules that clean a record before a model or a person reads it:
// content/rules.json, parsed when this file loads, so a bad table fails at
// startup. They run in the file's order, and each one sees the record as the
// rules before it left it. The terminal scripts (cli/) load this as plain
// Node, so its imports are relative.
import { z } from "zod";

import file from "../../content/rules.json";
import { customer } from "./customer";

/** What one rule changed in one field. */
export type Change = {
  rule: string;
  field: string;
  from: unknown;
  to: unknown;
};

const name = z.string().trim().min(1);

const pattern = name.refine((source) => {
  try {
    return Boolean(new RegExp(source, "i"));
  } catch {
    return false;
  }
}, "This isn't a regular expression.");

const Condition = z.union([
  /** The text matches the pattern, in upper or lower case. */
  z.strictObject({ matches: pattern }),
  /** The field is null, absent or blank. */
  z.strictObject({ missing: z.literal(true) }),
  /** The number is above this one. */
  z.strictObject({ over: z.number() }),
]);

const Action = z.union([
  z.strictObject({ set: z.record(name, z.string()) }),
  /** The field with a phone number to write as E.164. */
  z.strictObject({ normalize: name }),
  /** Names the company after the domain in `email`. */
  z.strictObject({ companyFromEmail: z.literal(true) }),
  /** The field that a person must check. */
  z.strictObject({ flag: name }),
]);

export const RulesSchema = z
  .array(
    z.strictObject({
      id: z.string().regex(/^[a-z0-9-]+$/, "Use only a to z, 0 to 9 and -."),
      on: z.enum(["ticket", "contact", "invoice"]),
      /** Every condition must hold, each on the field it is named after. */
      when: z.record(name, Condition),
      then: Action,
    }),
  )
  .superRefine((rules, context) => {
    const ids = rules.map(({ id }) => id);
    const teams = customer.teams.map(({ id }) => id);
    rules.forEach(({ id, on, then }, i) => {
      if (ids.indexOf(id) !== i) {
        context.addIssue({
          code: "custom",
          path: [i, "id"],
          message: `There is already a rule "${id}".`,
        });
      }
      // A document has no list of applied changes.
      if (on === "invoice" && !("flag" in then)) {
        context.addIssue({
          code: "custom",
          path: [i, "then"],
          message: "A rule on an invoice can only flag a field.",
        });
      }
      if ("set" in then && "team" in then.set) {
        const { team } = then.set;
        if (!teams.includes(team)) {
          context.addIssue({
            code: "custom",
            path: [i, "then", "set", "team"],
            message: `There is no team "${team}".`,
          });
        }
      }
    });
  });

export type Rule = z.infer<typeof RulesSchema>[number];

export const rules: readonly Rule[] = RulesSchema.parse(file);

/**
 * A phone number as E.164: "+", the country code and the number. Ten digits
 * without a "+" are taken as North American. Undefined when the text can't be
 * one number: under 7 digits, over 15, or a national number that starts with
 * 0, whose country nobody can tell.
 */
export function normalizePhone(text: string): string | undefined {
  const number = text
    .replace(/\s*(?:extension|ext|x|#)[.:]?\s*\d{1,6}\s*$/i, "")
    // "+44 (0)20": the 0 is only dialled inside the country.
    .replace(/(\+\s*\d{1,3}\s*)\(0\)/, "$1");
  const typed = number.replace(/\D/g, "");
  const international = number.includes("+") || typed.startsWith("00");
  const digits = international ? typed.replace(/^00/, "") : typed;
  if (digits.length < 7 || digits.length > 15 || digits.startsWith("0")) {
    return undefined;
  }
  return !international && digits.length === 10 ? `+1${digits}` : `+${digits}`;
}

/** "Brightline Retail" for "ana@mail.brightline-retail.co.uk". */
function companyOf(email: string): string | undefined {
  const domain = /@([a-z0-9.-]+\.[a-z]{2,})/i.exec(email)?.[1].toLowerCase();
  const company = domain
    ?.replace(/\.[a-z]+$/, "")
    // The first half of an ending such as .co.uk.
    .replace(/\.(?:co|com|org|net|ac|gov)$/, "")
    .split(".")
    .at(-1);
  return (
    company
      ?.split("-")
      .filter(Boolean)
      .map((word) => word[0].toUpperCase() + word.slice(1))
      .join(" ") || undefined
  );
}

const isMissing = (value: unknown) =>
  value === null ||
  value === undefined ||
  (typeof value === "string" && value.trim() === "");

function holds(condition: Rule["when"][string], value: unknown): boolean {
  if ("missing" in condition) return isMissing(value);
  if ("over" in condition) {
    return typeof value === "number" && value > condition.over;
  }
  return (
    typeof value === "string" && new RegExp(condition.matches, "i").test(value)
  );
}

/** The fields the action gives a value. Undefined means it has none to give. */
function valuesOf(
  then: Rule["then"],
  record: Record<string, unknown>,
): Record<string, string | undefined> {
  if ("set" in then) return then.set;
  if ("normalize" in then) {
    const value = record[then.normalize];
    return {
      [then.normalize]:
        typeof value === "string" ? normalizePhone(value) : undefined,
    };
  }
  if ("companyFromEmail" in then) {
    const { email } = record;
    return {
      company: typeof email === "string" ? companyOf(email) : undefined,
    };
  }
  return {};
}

/**
 * Runs the table's rules for this kind of record. Returns a new record, each
 * change a rule made to it, and the fields a person must check. A rule that
 * leaves the record as it was records nothing.
 */
export function applyRules<T>(
  on: Rule["on"],
  record: T,
  table: readonly Rule[] = rules,
): { record: T; applied: Change[]; flags: string[] } {
  const current: Record<string, unknown> = {
    ...(record as Record<string, unknown>),
  };
  const applied: Change[] = [];
  const flags = new Set<string>();
  for (const { id, on: kind, when, then } of table) {
    if (kind !== on) continue;
    const fires = Object.entries(when).every(([field, condition]) =>
      holds(condition, current[field]),
    );
    if (!fires) continue;
    if ("flag" in then) flags.add(then.flag);
    for (const [field, to] of Object.entries(valuesOf(then, current))) {
      const from = current[field] ?? null;
      if (to === undefined || to === from) continue;
      current[field] = to;
      applied.push({ rule: id, field, from, to });
    }
  }
  return { record: current as T, applied, flags: [...flags] };
}
