import "server-only";

import { cron } from "inngest";

import { inngest } from "@/inngest/client";
import { remindersRequested } from "@/inngest/events";
import { getItem, waitingSince } from "@/lib/inbox";
import { notify } from "@/lib/notify";
import { getRequest, openSince } from "@/lib/requests";

/** How long a document waits for review before the reviewers hear of it. */
const WAITING_HOURS = 24;

/** How long a request stays open before its team hears of it. */
const OPEN_DAYS = 7;

/**
 * Every day at 09:00 UTC, or when someone asks: reminds the reviewers of
 * documents that wait too long, and the teams of requests nobody started.
 *
 * Each reminder is a step of its own, so a retry sends only the ones that
 * failed. The engine stores what a step returns, so the find steps return ids:
 * each reminder looks up the name it needs, and is skipped when someone has
 * dealt with the matter since.
 */
export const reminders = inngest.createFunction(
  { id: "reminders", triggers: [cron("0 9 * * *"), remindersRequested] },
  async ({ step }) => {
    const waiting = await step.run("find-waiting", async () =>
      (await waitingSince(WAITING_HOURS)).map(({ id }) => id),
    );
    for (const id of waiting) {
      await step.run(`remind-${id}`, async () => {
        const item = await getItem(id);
        if (item?.status !== "awaiting_review") return;
        await notify(
          "reviewers",
          `${item.name} has waited over ${WAITING_HOURS} hours for review.`,
          "/admin/inbox",
        );
      });
    }

    const stale = await step.run("find-stale", async () =>
      (await openSince(OPEN_DAYS)).map(({ id }) => id),
    );
    for (const id of stale) {
      await step.run(`check-in-${id}`, async () => {
        const request = await getRequest(id);
        if (request?.status !== "open") return;
        await notify(
          request.team,
          `"${request.title}" has been open for over ${OPEN_DAYS} days.`,
          `/requests/${id}`,
        );
      });
    }

    return { waiting: waiting.length, stale: stale.length };
  },
);
