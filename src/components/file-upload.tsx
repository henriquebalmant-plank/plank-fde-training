"use client";

import { useRef, useState } from "react";

import { PendingButton } from "@/components/pending-button";
import { cn } from "cn";

type FileUploadProps = {
  /** Reads the file in the form's `name` field. */
  action: (formData: FormData) => Promise<void>;
  name: string;
  /** The file types the picker offers, such as `video/*`. */
  accept: string;
  /** The button's text, and the input's accessible name. */
  label: string;
  /** The button's text while the action runs. */
  busy: string;
  /** A larger file shows a message and isn't sent. */
  maxBytes?: number;
  variant?: "default" | "outline";
};

const MEGABYTE = 1024 * 1024;

/** What to tell someone whose file is over the limit. */
export function tooLargeMessage(bytes: number, maxBytes: number): string {
  // Rounded up, so a file just over 4 MB doesn't read "4 MB".
  const size = Math.ceil((bytes / MEGABYTE) * 10) / 10;
  // Rounded down, so a file of the size it names is accepted.
  const limit = Math.floor((maxBytes / MEGABYTE) * 10) / 10;
  return `That file is ${size} MB. Choose one up to ${limit} MB.`;
}

/**
 * Opens the file picker; choosing a file submits the form. The form has no box
 * of its own: put it in a wrapping flex row, where the message gets its own line.
 */
export function FileUpload({
  action,
  name,
  accept,
  label,
  busy,
  maxBytes,
  variant = "default",
}: FileUploadProps) {
  const input = useRef<HTMLInputElement>(null);
  const [error, setError] = useState<string>();
  return (
    <form action={action} className="contents">
      <input
        ref={input}
        type="file"
        name={name}
        accept={accept}
        aria-label={label}
        className="hidden"
        onChange={(event) => {
          const { files, form } = event.currentTarget;
          const file = files?.[0];
          // Clearing the choice is also a change.
          if (!file) return;
          if (maxBytes !== undefined && file.size > maxBytes) {
            setError(tooLargeMessage(file.size, maxBytes));
            // Choosing the same file again is then a change too.
            event.currentTarget.value = "";
            return;
          }
          setError(undefined);
          // Through the form's action, so the button shows it is running.
          form?.requestSubmit();
        }}
      />
      <PendingButton
        type="button"
        busy={busy}
        variant={variant}
        className={cn(
          "h-11 rounded-[10px] px-4.5 text-[15px]",
          variant === "outline" &&
            "border-[#a1a1a1] disabled:border-transparent disabled:bg-[#6b6b6b] disabled:text-white disabled:opacity-100",
        )}
        onClick={() => input.current?.click()}
      >
        {label}
      </PendingButton>
      {error && (
        <p role="alert" className="basis-full text-sm text-[#b42318]">
          {error}
        </p>
      )}
    </form>
  );
}
