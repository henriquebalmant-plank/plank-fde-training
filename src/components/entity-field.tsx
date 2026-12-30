import type { ComponentProps } from "react";

import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  NativeSelect,
  NativeSelectOption,
} from "@/components/ui/native-select";
import { Textarea } from "@/components/ui/textarea";

const CONTROL = "rounded-[10px] border-[#a1a1a1] px-3 md:text-[15px]/5.5";
// NativeSelect puts className on the box around its select.
const SELECT =
  "w-full [&_select]:h-11 [&_select]:rounded-[10px] [&_select]:border-[#a1a1a1] [&_select]:pl-3 [&_select]:text-base md:[&_select]:text-[15px]";

type EntityFieldProps = {
  name: string;
  label: string;
  kind: "text" | "multiline" | "email" | "number" | "choice";
  required?: boolean;
  /** The most characters. */
  max?: number;
  options?: readonly string[];
  /** What the field starts with, and what is stored when it stays empty. */
  initial?: string;
  /** What was typed before the form came back with an error. */
  value?: string;
  errors?: string[];
};

/** One field of a generated entity's form, with its label and its error. */
export function EntityField({
  name,
  label,
  kind,
  required,
  max,
  options = [],
  initial,
  value,
  errors,
}: EntityFieldProps) {
  // Prefixed, because the page has ids of its own, such as "content".
  const id = `field-${name}`;
  const error = errors?.[0];
  const start = value ?? initial ?? "";
  const shared = {
    id,
    name,
    defaultValue: start,
    "aria-required": required,
    ...(error && { "aria-invalid": true, "aria-describedby": `${id}-error` }),
  };
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <Label htmlFor={id} className="justify-between text-[15px]/5.5">
        {label}
        {!required && initial === undefined && (
          <span className="font-normal text-muted-foreground">Optional</span>
        )}
      </Label>
      {kind === "choice" ? (
        // React doesn't apply a changed defaultValue to a select, so the key
        // makes a new one.
        <NativeSelect key={start} className={SELECT} {...shared}>
          {initial === undefined && (
            <NativeSelectOption value="">
              {required ? "Choose one" : "None"}
            </NativeSelectOption>
          )}
          {options.map((option) => (
            <NativeSelectOption key={option} value={option}>
              {option}
            </NativeSelectOption>
          ))}
        </NativeSelect>
      ) : kind === "multiline" ? (
        <Textarea
          maxLength={max}
          className={`min-h-23 py-2.5 ${CONTROL}`}
          {...shared}
        />
      ) : (
        <Input
          {...INPUT[kind]}
          maxLength={max}
          autoComplete="off"
          className={`h-11 ${CONTROL}`}
          {...shared}
        />
      )}
      {error && (
        <p
          id={`${id}-error`}
          role="alert"
          className="text-sm font-medium text-chat-danger dark:text-destructive"
        >
          {error}
        </p>
      )}
    </div>
  );
}

// A number is text with a number's keyboard: a number input sends nothing at
// all for "12a", so its error could not name the mistake.
const INPUT: Record<"text" | "email" | "number", ComponentProps<"input">> = {
  text: { type: "text" },
  email: { type: "text", inputMode: "email" },
  number: { type: "text", inputMode: "decimal" },
};
