"use client";

import { useActionState, useState } from "react";

import { Button } from "@/components/ui/button";

import { forgetEverything } from "./actions";
import { ForgetButton } from "./forget-button";

/** The Forget all button, which asks before it forgets anything. */
export function ForgetAll({ count }: { count: number }) {
  // "cancelled" shows the button again and gives it the focus back.
  const [step, setStep] = useState<"start" | "confirm" | "cancelled">("start");

  if (step !== "confirm") {
    return (
      <ForgetButton
        autoFocus={step === "cancelled"}
        onClick={() => setStep("confirm")}
      >
        Forget all
      </ForgetButton>
    );
  }
  return (
    <ConfirmForgetAll count={count} onCancel={() => setStep("cancelled")} />
  );
}

export function ConfirmForgetAll({
  count,
  onCancel,
}: {
  count: number;
  onCancel: () => void;
}) {
  const [{ failed }, formAction, pending] = useActionState(forgetEverything, {
    failed: false,
  });

  return (
    <form
      action={formAction}
      aria-labelledby="forget-all-question"
      className="w-full rounded-xl border border-[#a3a3a3] p-4.5"
    >
      <p id="forget-all-question" className="font-semibold">
        {count === 1 ? "Forget 1 fact?" : `Forget all ${count} facts?`}
      </p>
      <p className="mt-1 text-[15px] text-[#595959]">
        This can&apos;t be undone. Your conversations stay.
      </p>
      {failed && !pending && (
        <p role="alert" className="mt-1.5 text-sm text-chat-danger">
          Couldn&apos;t forget them. Nothing changed.
        </p>
      )}
      <div className="mt-3.5 flex gap-2">
        <Button
          type="submit"
          disabled={pending}
          className="h-11 bg-chat-danger px-3.5 text-white hover:bg-chat-danger/90"
        >
          {pending ? "Forgetting…" : failed ? "Try again" : "Forget all"}
        </Button>
        {/* Focus starts on the choice that changes nothing. */}
        <ForgetButton
          autoFocus
          className="h-11"
          disabled={pending}
          onClick={onCancel}
        >
          Cancel
        </ForgetButton>
      </div>
    </form>
  );
}
