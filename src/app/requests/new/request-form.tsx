"use client";

import { useActionState } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  NativeSelect,
  NativeSelectOption,
} from "@/components/ui/native-select";
import { Textarea } from "@/components/ui/textarea";
import {
  PRIORITIES,
  PRIORITY_LABELS,
  type TeamOption,
} from "@/lib/request-model";

import { submitRequest, type RequestFormState } from "./actions";

const initialState: RequestFormState = {};

/** The field's first error, shown under it and linked with aria-describedby. */
function FieldError({ id, errors }: { id: string; errors?: string[] }) {
  if (!errors?.length) return null;
  return (
    <p id={id} className="text-sm text-destructive">
      {errors[0]}
    </p>
  );
}

// A plain <form action> posts to the Server Action, so the form submits and
// shows errors even before JavaScript loads (or without it).
export function RequestForm({ teams }: { teams: readonly TeamOption[] }) {
  const [state, formAction, pending] = useActionState(
    submitRequest,
    initialState,
  );
  const errors = state.errors ?? {};
  const values = state.values;
  const errorCount = Object.values(errors).filter(
    (list) => list?.length,
  ).length;

  // Props that mark a field invalid and point at its error message.
  const invalid = (field: keyof typeof errors) =>
    errors[field]?.length
      ? { "aria-invalid": true, "aria-describedby": `${field}-error` }
      : {};

  return (
    <form action={formAction} className="mt-6 grid gap-6">
      {/* Removed while submitting, so that it is inserted, and therefore
          announced, again even when the count has not changed. */}
      {!pending && errorCount > 0 && (
        <p role="alert" className="text-sm text-destructive">
          {errorCount === 1
            ? "1 field needs fixing"
            : `${errorCount} fields need fixing`}
        </p>
      )}

      <div className="grid gap-2">
        <Label htmlFor="title">Title</Label>
        <Input
          id="title"
          name="title"
          defaultValue={values?.title}
          aria-required="true"
          {...invalid("title")}
        />
        <FieldError id="title-error" errors={errors.title} />
      </div>

      <div className="grid gap-2">
        <Label htmlFor="details">Details</Label>
        <Textarea
          id="details"
          name="details"
          rows={5}
          defaultValue={values?.details}
          aria-required="true"
          {...invalid("details")}
        />
        <FieldError id="details-error" errors={errors.details} />
      </div>

      <div className="grid gap-2">
        <Label htmlFor="team">Team</Label>
        {/* React does not re-apply a changed defaultValue to a <select>, so
            the key remounts it with the submitted value. */}
        <NativeSelect
          key={values?.team ?? ""}
          id="team"
          name="team"
          className="w-full"
          defaultValue={values?.team ?? ""}
          aria-required="true"
          {...invalid("team")}
        >
          <NativeSelectOption value="">Choose a team</NativeSelectOption>
          {teams.map(({ id, label }) => (
            <NativeSelectOption key={id} value={id}>
              {label}
            </NativeSelectOption>
          ))}
        </NativeSelect>
        <FieldError id="team-error" errors={errors.team} />
      </div>

      <div className="grid gap-2">
        <Label htmlFor="priority">Priority</Label>
        <NativeSelect
          key={values?.priority ?? "medium"}
          id="priority"
          name="priority"
          className="w-full"
          defaultValue={values?.priority ?? "medium"}
          {...invalid("priority")}
        >
          {PRIORITIES.map((priority) => (
            <NativeSelectOption key={priority} value={priority}>
              {PRIORITY_LABELS[priority]}
            </NativeSelectOption>
          ))}
        </NativeSelect>
        <FieldError id="priority-error" errors={errors.priority} />
      </div>

      <div>
        <Button type="submit" disabled={pending}>
          {pending ? "Submitting…" : "Submit request"}
        </Button>
      </div>
    </form>
  );
}
