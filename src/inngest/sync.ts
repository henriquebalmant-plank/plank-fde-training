import "server-only";

import { cron } from "inngest";

import { inngest } from "@/inngest/client";
import { ticketsSyncRequested } from "@/inngest/events";
import { config } from "@/lib/config";
import { query } from "@/lib/db";
import { githubConnect, githubEnabled } from "@/lib/github";
import { withMcp } from "@/lib/mcp";
import { pullTickets } from "@/lib/tickets";

/**
 * Every 15 minutes, or when someone asks: copies the tickets that changed into
 * Postgres. Without a ticketing system it does nothing. A pull that fails is
 * tried again, and the copy keeps answering meanwhile.
 *
 * The engine stores what a step returns, so the step returns only a count.
 */
export const syncTickets = inngest.createFunction(
  {
    id: "sync-tickets",
    triggers: [cron("*/15 * * * *"), ticketsSyncRequested],
  },
  async ({ step }) => {
    const { github } = config;
    if (!githubEnabled(github)) return { skipped: "not configured" };
    const pulled = await step.run("pull", () =>
      withMcp(githubConnect(github), (mcp) =>
        pullTickets(query, mcp, github.repo),
      ),
    );
    return { pulled };
  },
);
