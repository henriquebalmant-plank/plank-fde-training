"use client";

import { useActionState } from "react";

import { PendingButton } from "@/components/pending-button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";

import { createVersion } from "./actions";
import { MAX_NOTE, MAX_TEXT } from "./limits";

const FIELD = "rounded-[10px] border-[#a1a1a1] px-3 py-2.5 md:text-[15px]/5.5";

/** Adds a version, starting from the newest one's text. */
export function VersionForm({ newest }: { newest: string }) {
  const [state, action] = useActionState(createVersion, {});
  const errors = state.errors ?? {};

  // Props that mark a field invalid and point at its error message.
  const invalid = (field: "note" | "text") =>
    errors[field]?.length
      ? { "aria-invalid": true, "aria-describedby": `${field}-error` }
      : {};

  return (
    <form action={action} className="flex flex-col items-start gap-4">
      <div className="flex w-full flex-col gap-1.5">
        <Label htmlFor="note" className="text-[15px]/5.5">
          What changed
        </Label>
        <Input
          id="note"
          name="note"
          maxLength={MAX_NOTE}
          autoComplete="off"
          defaultValue={state.values?.note}
          className={`h-11 ${FIELD}`}
          {...invalid("note")}
        />
        <FieldError id="note-error" errors={errors.note} />
      </div>
      <div className="flex w-full flex-col gap-1.5">
        <Label htmlFor="text" className="text-[15px]/5.5">
          Instructions
        </Label>
        <Textarea
          id="text"
          name="text"
          maxLength={MAX_TEXT}
          defaultValue={state.values?.text ?? newest}
          className={`min-h-50 ${FIELD}`}
          {...invalid("text")}
        />
        <FieldError id="text-error" errors={errors.text} />
      </div>
      {state.error && (
        <p role="alert" className="text-sm font-medium text-chat-danger">
          {state.error}
        </p>
      )}
      <PendingButton
        busy="Adding…"
        className="h-11 rounded-[10px] px-4.5 text-[15px]"
      >
        Add version
      </PendingButton>
    </form>
  );
}

function FieldError({ id, errors }: { id: string; errors?: string[] }) {
  if (!errors?.length) return null;
  return (
    <p id={id} role="alert" className="text-sm font-medium text-chat-danger">
      {errors[0]}
    </p>
  );
}
