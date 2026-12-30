"use server";

import { refresh } from "next/cache";

import { config } from "@/lib/config";
import { query } from "@/lib/db";
import { githubConnect, githubEnabled } from "@/lib/github";
import { withMcp } from "@/lib/mcp";
import { pullTickets } from "@/lib/tickets";

/** How the last press of Sync now ended. */
export type SyncState = "idle" | "pulled" | "failed";

// Public by design until sign-in exists (WB-21): anyone can start a pull. It
// only reads from GitHub, and after the first one it asks only for changes.

/**
 * Pulls what changed and shows the page again. A pull that fails keeps the
 * copy as it is, so the page can still show it.
 */
export async function syncNow(): Promise<SyncState> {
  const { github } = config;
  // The page has no button then, so this means a forged request.
  if (!githubEnabled(github)) return "idle";

  let state: SyncState = "pulled";
  try {
    await withMcp(githubConnect(github), (mcp) =>
      pullTickets(query, mcp, github.repo),
    );
  } catch (error) {
    console.error(
      "Pulling the tickets failed:",
      error instanceof Error ? error.message : "unknown error",
    );
    state = "failed";
  }
  refresh();
  return state;
}
