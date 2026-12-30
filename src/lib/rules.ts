// Deterministic rules that clean a record before any model reads it. The rule
// table comes with WB-153; until then no rule applies.

/** What one rule changed in a record. */
export type Change = {
  /** The rule's id. */
  rule: string;
  field: string;
  from: unknown;
  to: unknown;
};

/** The record as the rules leave it, what they changed, and fields to check. */
export function applyRules<T>(
  _on: "ticket" | "contact" | "invoice",
  record: T,
): { record: T; applied: Change[]; flags: string[] } {
  return { record, applied: [], flags: [] };
}
