"use server";

import { refresh } from "next/cache";

import { config } from "@/lib/config";
import { githubEnabled } from "@/lib/github";
import { pullIssues, syncContacts, syncRequests } from "@/lib/sync";

/** How the last press of Sync now or Reconcile now ended. */
export type SyncState = "idle" | "pulled" | "failed";

// Public by design until sign-in exists (WB-21): anyone can start a pull. It
// only reads from GitHub.

/**
 * Syncs, or reconciles when the form's `mode` says so, and shows the page
 * again. A pull that fails keeps the copy as it is, so the page can still show
 * it.
 */
export async function syncNow(
  _previous: SyncState,
  form: FormData,
): Promise<SyncState> {
  // The page has no button then, so this means a forged request.
  if (!githubEnabled(config.github)) return "idle";

  let state: SyncState = "pulled";
  try {
    if (form.get("mode") === "reconcile") {
      await pullIssues({ full: true });
    } else {
      await pullIssues();
      await syncRequests();
      await syncContacts();
    }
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
