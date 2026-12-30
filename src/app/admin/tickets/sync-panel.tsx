"use client";

import { useActionState, type ReactNode } from "react";

import { PendingButton } from "@/components/pending-button";

import { syncNow, type SyncState } from "./actions";

type SyncPanelProps = {
  /** What the assistant calls itself. */
  assistant: string;
  /** The page's heading, which the buttons sit beside. */
  children: ReactNode;
  /** Whether the person may start a pull. */
  canSync: boolean;
  /** How long ago the copy was pulled; undefined before the first pull. */
  age?: string;
};

const BUTTONS = [
  { mode: "reconcile", label: "Reconcile now", busy: "Reconciling…" },
  { mode: "sync", label: "Sync now", busy: "Syncing…" },
];

export function SyncPanelView({
  assistant,
  children,
  canSync,
  age,
  state,
  action,
}: SyncPanelProps & {
  state: SyncState;
  action: (form: FormData) => void;
}) {
  return (
    <>
      <div className="flex flex-wrap items-start justify-between gap-4">
        {children}
        <div className="flex flex-wrap gap-2">
          {/* A form each, so only the pressed button turns busy. */}
          {(canSync ? BUTTONS : []).map(({ mode, label, busy }) => (
            <form key={mode} action={action}>
              <input type="hidden" name="mode" value={mode} />
              <PendingButton
                busy={busy}
                variant="outline"
                className="h-11 rounded-[10px] border-[#a1a1a1] px-3.5"
              >
                {label}
              </PendingButton>
            </form>
          ))}
        </div>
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
            Last pulled {age}. {assistant} pulls every 15 minutes and reconciles
            every night.
          </p>
        )
      )}
    </>
  );
}

/** The heading with its buttons, and the copy's age or why it is old. */
export function SyncPanel(props: SyncPanelProps) {
  // Unwrapped, so the forms work without JavaScript. One state for both
  // buttons, so a pull that works clears the other's failure.
  const [state, action] = useActionState(syncNow, "idle" as SyncState);
  return <SyncPanelView {...props} state={state} action={action} />;
}
