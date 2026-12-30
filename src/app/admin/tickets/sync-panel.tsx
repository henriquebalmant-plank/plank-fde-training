"use client";

import { useActionState, type ReactNode } from "react";

import { PendingButton } from "@/components/pending-button";

import { syncNow, type SyncState } from "./actions";

type SyncPanelProps = {
  /** The page's heading, which the button sits beside. */
  children: ReactNode;
  /** How long ago the copy was pulled; undefined before the first pull. */
  age?: string;
  /** How many tickets the copy has. */
  total: number;
};

export function SyncPanelView({
  children,
  age,
  total,
  state,
  action,
}: SyncPanelProps & { state: SyncState; action: () => void }) {
  return (
    <>
      <div className="flex flex-wrap items-start justify-between gap-4">
        {children}
        <form action={action}>
          <PendingButton
            busy="Syncing…"
            variant="outline"
            className="h-11 rounded-[10px] border-[#a1a1a1] px-3.5"
          >
            Sync now
          </PendingButton>
        </form>
      </div>
      {state === "failed" ? (
        <p
          role="alert"
          className="rounded-[10px] border border-chat-danger-border px-4 py-3 text-[15px]/5.5 text-chat-danger"
        >
          The pull failed.{" "}
          {age ? `This copy is from ${age}.` : "No pull has finished yet."}
        </p>
      ) : (
        age && (
          <p className="text-sm text-muted-foreground">
            Last pulled {age}. {total} {total === 1 ? "ticket" : "tickets"}.
            WorkBot pulls every 15 minutes.
          </p>
        )
      )}
    </>
  );
}

/** The heading with Sync now, and the copy's age or why it is old. */
export function SyncPanel(props: SyncPanelProps) {
  // Unwrapped, so the form works without JavaScript.
  const [state, action] = useActionState<SyncState>(syncNow, "idle");
  return <SyncPanelView {...props} state={state} action={action} />;
}
