// The customer: content/customers/<id>.json, read when this file loads, so a
// bad file fails at startup. CUSTOMER names the file; unset, it is Fieldstone
// Supply. Everything that differs between customers is there, and the code reads
// it from here. For the server and the terminal scripts (cli/) only: a Client
// Component gets what it shows as props. The scripts load it as plain Node, so
// its imports are relative, and config.ts, which they can't load, takes the id
// from here.
import { readFileSync } from "node:fs";
import path from "node:path";

import { z } from "zod";

import defaultSettings from "../../content/defaults.json";
import { SECTIONS, type Section } from "./sections";
import {
  longerWindows,
  OverridesSchema,
  resolve,
  SettingsSchema,
  type FirstRoutes,
  type Overrides,
  type Settings,
} from "./settings";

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
  /** The teams that the assistant sends security incidents and HR matters to. */
  escalation: Record<"security" | "hr", string>;
  /** The folder in content/ with this customer's knowledge base. */
  knowledge: string;
  /** The knowledge base's sections that a customer may read. */
  customerSections: Section[];
  /** What this customer changes in content/defaults.json. */
  settings?: Overrides;
};

const defaults = SettingsSchema.parse(defaultSettings);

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
    escalation: z.strictObject({ security: z.string(), hr: z.string() }),
    // One folder name, so it can't lead out of content/.
    knowledge: z
      .string()
      .regex(
        /^knowledge(?:-[a-z0-9]+)*$/,
        'Use a folder in content/ named "knowledge" or "knowledge-<name>".',
      ),
    customerSections: z.array(z.enum(SECTIONS)).min(1),
    settings: OverridesSchema.optional(),
  })
  .superRefine(({ teams, filing, escalation, settings }, context) => {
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
    for (const [field, named] of Object.entries({ filing, escalation })) {
      for (const [kind, team] of Object.entries(named)) {
        if (!ids.includes(team)) {
          context.addIssue({
            code: "custom",
            path: [field, kind],
            message: `There is no team "${team}".`,
          });
        }
      }
    }
    for (const { field, max } of longerWindows(defaults, settings)) {
      context.addIssue({
        code: "custom",
        path: ["settings", "retention", field],
        message: `A customer may only shorten this: use ${max} or fewer.`,
      });
    }
  });

const DEFAULT_CUSTOMER = "fieldstone-supply";

/** The customer with this id. The id is checked before it becomes a path. */
export function loadCustomer(id: string): Customer & { id: string } {
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(id)) {
    throw new Error(
      `Invalid CUSTOMER "${id}": expected the name of a file in content/customers, without .json.`,
    );
  }
  const file = path.join(process.cwd(), "content", "customers", `${id}.json`);
  let text: string;
  try {
    text = readFileSync(file, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    throw new Error(`Invalid CUSTOMER: no file content/customers/${id}.json.`);
  }
  const parsed = CustomerSchema.safeParse(JSON.parse(text));
  if (!parsed.success) {
    throw new Error(
      `content/customers/${id}.json: ${z.prettifyError(parsed.error)}`,
    );
  }
  return { ...parsed.data, id };
}

// next.config.ts writes the build's CUSTOMER here, so a build serves one
// customer, whatever the environment it starts in.
export const customer = loadCustomer(process.env.CUSTOMER || DEFAULT_CUSTOMER);

/** The customer's settings over the defaults, under the routes from ROUTES. */
export function settingsWith(routes: FirstRoutes = {}): Settings {
  return resolve(defaults, customer.settings ?? {}, { routes });
}

/** The teams' ids as a phrase: "engineering, design and people". */
export function teamList(teams: Customer["teams"]): string {
  const ids = teams.map(({ id }) => id);
  return ids.length < 2
    ? ids.join("")
    : `${ids.slice(0, -1).join(", ")} and ${ids.at(-1)}`;
}
