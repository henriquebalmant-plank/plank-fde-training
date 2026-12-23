import "server-only";

import { cron } from "inngest";

import { inngest } from "@/inngest/client";
import { watchRequested } from "@/inngest/events";
import { config } from "@/lib/config";
import { query } from "@/lib/db";
import { notify } from "@/lib/notify";
import { traceSummary } from "@/lib/tracing";

/** Fewer calls than this in the hour say nothing about the failure rate. */
const MIN_CALLS = 10;

/** The share of failed calls, in percent, that is still normal. */
const MAX_FAILED_PERCENT = 10;

/**
 * Every hour, or when someone asks: reads the traces and tells ops when too
 * many model calls failed in the last hour, or the last day cost too much. It
 * keeps telling them each hour for as long as that holds.
 *
 * Each alert is a step of its own, so a retry sends only the one that failed.
 * The engine stores what a step returns, so an alert holds numbers only.
 */
export const watch = inngest.createFunction(
  { id: "watch", triggers: [cron("0 * * * *"), watchRequested] },
  async ({ step }) => {
    const alerts = await step.run("check", check);
    for (const [i, message] of alerts.entries()) {
      await step.run(`alert-${i + 1}`, () =>
        notify("ops", message, "/admin/traces"),
      );
    }
    return { alerts: alerts.length };
  },
);

async function check(): Promise<string[]> {
  const [hour, day] = await Promise.all([
    traceSummary(query, 1),
    traceSummary(query, 24),
  ]);
  const alerts: string[] = [];
  // Whole numbers on both sides, so exactly 10% never rounds to more.
  const tooMany = hour.errors * 100 > hour.calls * MAX_FAILED_PERCENT;
  if (hour.calls >= MIN_CALLS && tooMany) {
    const percent = ((hour.errors / hour.calls) * 100).toFixed(1);
    alerts.push(
      `${hour.errors} of ${hour.calls} model calls failed in the last hour (${percent}%).`,
    );
  }
  if (day.dollars > config.alertDailyDollars) {
    alerts.push(
      `Model calls cost $${day.dollars.toFixed(2)} in the last 24 hours, over the $${config.alertDailyDollars.toFixed(2)} budget.`,
    );
  }
  return alerts;
}
