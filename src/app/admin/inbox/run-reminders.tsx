"use client";

import { useRouter } from "next/navigation";
import { useActionState, useEffect } from "react";

import { PendingButton } from "@/components/pending-button";

import { runReminders } from "./actions";
import { pollWhileVisible } from "./poll";

const INTERVAL_MS = 2_000;

/** How long after a press the page waits for the workflow's messages. */
const REFRESH_MS = 15_000;

/** Calls `run` as `pollWhileVisible` does, for 15 seconds. Returns how to stop. */
export function refreshForAWhile(
  page: Parameters<typeof pollWhileVisible>[0],
  run: () => void,
): () => void {
  const stop = pollWhileVisible(page, run, INTERVAL_MS);
  const timeout = setTimeout(stop, REFRESH_MS);
  return () => {
    clearTimeout(timeout);
    stop();
  };
}

export function RunRemindersView({
  action,
  started = false,
}: {
  action: () => void;
  started?: boolean;
}) {
  return (
    <div className="flex flex-col gap-1.5 sm:items-end">
      <form action={action}>
        <PendingButton
          busy="Starting…"
          variant="outline"
          className="h-11 rounded-[10px] border-[#a1a1a1] px-3.5"
        >
          Run the reminders now
        </PendingButton>
      </form>
      {/* Always here: screen readers announce a change to a status, not a new one. */}
      <p
        id="reminders-status"
        role="status"
        className="text-sm text-muted-foreground"
      >
        {started &&
          "The reminders are running. New messages will appear below if any are due."}
      </p>
    </div>
  );
}

/**
 * The button that runs the reminders. The workflow writes to the outbox after
 * the action has returned, so the page keeps refreshing for a while.
 */
export function RunReminders() {
  const router = useRouter();
  // The action returns nothing, so any state but `false` means it has run.
  // It goes to the hook unwrapped, so the form works without JavaScript.
  const [state, action, pending] = useActionState<false | void>(
    runReminders,
    false,
  );
  const started = state !== false;

  // `pending` restarts the 15 seconds when the button is pressed again.
  useEffect(() => {
    if (!started || pending) return;
    return refreshForAWhile(document, () => router.refresh());
  }, [started, pending, router]);

  return <RunRemindersView action={action} started={started} />;
}
