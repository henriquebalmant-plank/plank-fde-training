"use client";

import { useActionState } from "react";

import { PendingButton } from "@/components/pending-button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

import { signIn, type SignInState } from "./actions";

export function SignInFormView({
  next,
  state: { error },
  action,
}: {
  next?: string;
  state: SignInState;
  action: (form: FormData) => void;
}) {
  return (
    <form action={action} className="flex flex-col gap-4">
      {next && <input type="hidden" name="next" value={next} />}
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="key" className="text-[15px]/5.5">
          Your key
        </Label>
        <Input
          id="key"
          name="key"
          type="password"
          autoComplete="off"
          aria-required
          className="h-11 rounded-[10px] border-[#a1a1a1] px-3 text-base aria-invalid:border-chat-danger md:text-base"
          {...(error && {
            "aria-invalid": true,
            "aria-describedby": "key-error",
          })}
        />
        {error && (
          <p
            id="key-error"
            role="alert"
            className="text-sm text-chat-danger dark:text-destructive"
          >
            {error}
          </p>
        )}
      </div>
      <PendingButton
        busy="Signing in…"
        className="h-11 w-full rounded-[10px] bg-chat-accent text-[15px] text-white hover:bg-chat-accent/90"
      >
        Sign in
      </PendingButton>
    </form>
  );
}

/** Asks for the key. It works before JavaScript loads, too. */
export function SignInForm({ next }: { next?: string }) {
  const [state, action] = useActionState(signIn, {} as SignInState);
  return <SignInFormView next={next} state={state} action={action} />;
}
