import "server-only";

import { cron } from "inngest";

import { inngest } from "@/inngest/client";
import { settingsWith } from "@/lib/customer";
import { query } from "@/lib/db";
import { apply, RULES } from "@/lib/retention";

/**
 * Every night at 04:20 UTC, away from the reconciliation at 03:05 and between
 * two syncs: deletes the data that is past its window.
 *
 * Each rule is a step of its own, so a retry repeats only the one that failed,
 * and the counts of the others stay right.
 */
export const retention = inngest.createFunction(
  { id: "retention", triggers: [cron("20 4 * * *")] },
  async ({ step }) => {
    const windows = settingsWith().retention;
    const counts: Record<string, number> = {};
    for (const rule of RULES) {
      counts[rule.name] = await step.run(rule.name, () =>
        apply(query, rule, windows),
      );
    }
    return counts;
  },
);
