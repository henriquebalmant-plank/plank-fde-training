"use server";

import { refresh } from "next/cache";
import { z } from "zod";

import { config } from "@/lib/config";
import { query } from "@/lib/db";
import { addVersion, setShares, SYSTEM } from "@/lib/prompts";

import { MAX_NOTE, MAX_TEXT } from "./limits";

// /admin has no sign-in yet (WB-21), so anyone could send these. Both refuse
// on production, whatever the page shows: a Server Action is a public endpoint.
const READ_ONLY = "Prompts are read-only on production.";

/** Logs the message only: the whole error object can hold the prompt's text. */
function logFailure(what: string, error: unknown): void {
  console.error(
    `${what} failed:`,
    error instanceof Error ? error.message : "unknown error",
  );
}

export type SplitState = {
  error?: string;
  /** What was typed for each version, so the form can show it again. */
  values?: Record<string, string>;
};

const SHARE_ERROR = "Each share must be a whole number from 0 to 100.";

/** Version numbers with their shares, as the form sends them. */
const SplitSchema = z
  .record(
    z.string().regex(/^[1-9]\d{0,8}$/),
    z
      .string()
      .trim()
      .regex(/^\d{1,3}$/, SHARE_ERROR)
      .transform(Number)
      .refine((share) => share <= 100, SHARE_ERROR),
  )
  .superRefine((shares, context) => {
    const total = Object.values(shares).reduce((sum, share) => sum + share, 0);
    if (total !== 100) {
      context.addIssue({
        code: "custom",
        message: `The split adds up to ${total}%. It must add up to 100%.`,
      });
    }
  });

/** Saves the split. Each field is named share-<version>. */
export async function saveSplit(
  _state: SplitState,
  formData: FormData,
): Promise<SplitState> {
  if (config.environment === "production") return { error: READ_ONLY };

  const values: Record<string, string> = {};
  for (const [name, value] of formData) {
    if (name.startsWith("share-") && typeof value === "string") {
      values[name.slice("share-".length)] = value;
    }
  }
  const parsed = SplitSchema.safeParse(values);
  if (!parsed.success) {
    return { error: parsed.error.issues[0].message, values };
  }
  try {
    await setShares(query, SYSTEM, parsed.data);
  } catch (error) {
    logFailure("Saving the split", error);
    // Reloading also drops a version that the page shows and the table lacks.
    return {
      error: "The split wasn't saved. Reload the page and try again.",
      values,
    };
  }

  refresh();
  return {};
}

export type VersionState = {
  /** Each field's error messages, keyed by field name. */
  errors?: { note?: string[]; text?: string[] };
  /** What kept the whole form from being saved. */
  error?: string;
  /** What was typed, so the form can show it again. */
  values?: { note: string; text: string };
};

const VersionSchema = z.object({
  note: z
    .string()
    .trim()
    .min(1, "Say what changed.")
    .max(MAX_NOTE, `Use ${MAX_NOTE} characters or fewer.`),
  text: z
    .string()
    .trim()
    .min(1, "Write the instructions.")
    .max(
      MAX_TEXT,
      `Use ${MAX_TEXT.toLocaleString("en-US")} characters or fewer.`,
    ),
});

/** A form field as text: a missing field (or a file) counts as empty. */
function field(formData: FormData, name: string): string {
  const value = formData.get(name);
  // Browsers send a textarea's line breaks as \r\n.
  return typeof value === "string" ? value.replaceAll("\r\n", "\n") : "";
}

/** Adds a version, which gets no traffic until a split gives it some. */
export async function createVersion(
  _state: VersionState,
  formData: FormData,
): Promise<VersionState> {
  const values = {
    note: field(formData, "note"),
    text: field(formData, "text"),
  };
  if (config.environment === "production") return { error: READ_ONLY, values };

  const parsed = VersionSchema.safeParse(values);
  if (!parsed.success) {
    return { errors: z.flattenError(parsed.error).fieldErrors, values };
  }
  try {
    await addVersion(query, SYSTEM, parsed.data.text, parsed.data.note);
  } catch (error) {
    logFailure("Saving a version", error);
    return { error: "The version wasn't saved. Try again.", values };
  }

  refresh();
  return {};
}
