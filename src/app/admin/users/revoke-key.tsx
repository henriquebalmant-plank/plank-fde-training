"use client";

import { useState } from "react";

import { PendingButton } from "@/components/pending-button";
import { Button } from "@/components/ui/button";

import { revoke } from "./actions";

export const OUTLINE = "h-11 rounded-[10px] border-[#a1a1a1] px-3.5";

type KeyProps = {
  id: string;
  last4: string;
  /** Such as "Used 30 Dec, 14:02 UTC". */
  used: string;
  /** Whose key it is. */
  name: string;
};

/** One key with its Revoke button, which asks before it revokes anything. */
export function KeyRow(props: KeyProps) {
  // "kept" shows the button again and gives it the focus back.
  const [step, setStep] = useState<"start" | "confirm" | "kept">("start");
  const { last4, used, name } = props;

  if (step === "confirm") {
    return <ConfirmRevoke {...props} onKeep={() => setStep("kept")} />;
  }
  return (
    <div className="flex items-center justify-between gap-3">
      <div>
        <span className="font-mono text-sm">…{last4}</span>
        <div className="text-[13px]/5 text-muted-foreground">{used}</div>
      </div>
      <Button
        variant="outline"
        className={OUTLINE}
        aria-label={`Revoke ${name}’s key ending in ${last4}`}
        autoFocus={step === "kept"}
        onClick={() => setStep("confirm")}
      >
        Revoke
      </Button>
    </div>
  );
}

export function ConfirmRevoke({
  id,
  last4,
  name,
  onKeep,
}: KeyProps & { onKeep: () => void }) {
  return (
    <form
      action={revoke.bind(null, id)}
      aria-label={`Revoke the key ending in ${last4}`}
      className="flex flex-col gap-2.5 rounded-[10px] border border-chat-danger-border p-3"
    >
      <p className="text-sm/5">
        <span className="font-medium">
          Revoke <span className="font-mono">…{last4}</span>?
        </span>{" "}
        {name} is signed out wherever this key was used.
      </p>
      <div className="flex flex-wrap gap-2">
        <PendingButton
          busy="Revoking…"
          className="h-11 rounded-[10px] bg-chat-danger px-3.5 text-white hover:bg-chat-danger/90"
        >
          Revoke key
        </PendingButton>
        {/* Focus starts on the choice that changes nothing. */}
        <Button
          variant="outline"
          className={OUTLINE}
          autoFocus
          onClick={onKeep}
        >
          Keep it
        </Button>
      </div>
    </form>
  );
}
