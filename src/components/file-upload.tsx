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
  /** Lets someone choose several files at once. */
  multiple?: boolean;
  /**
   * A larger file shows a message and isn't sent. With `multiple`, the limit
   * is for all the files together.
   */
  maxBytes?: number;
  /** With `multiple`, more files show a message and none is sent. */
  maxFiles?: number;
  variant?: "default" | "outline";
};

const MEGABYTE = 1024 * 1024;

/** Rounded up, so a file just over 4 MB doesn't read "4 MB". */
const sizeInMegabytes = (bytes: number) =>
  Math.ceil((bytes / MEGABYTE) * 10) / 10;

/** Rounded down, so a file of the size it names is accepted. */
const limitInMegabytes = (bytes: number) =>
  Math.floor((bytes / MEGABYTE) * 10) / 10;

type ChosenFile = { name?: string; type?: string; size: number };

/**
 * Whether the file matches `accept`: a list of extensions (`.pdf`), types
 * (`image/png`) and wildcards (`video/*`). The picker can be told to show all
 * files, so it doesn't enforce this itself.
 */
function accepts(accept: string, { name = "", type = "" }: ChosenFile) {
  return accept.split(",").some((entry) => {
    const allowed = entry.trim().toLowerCase();
    if (allowed.startsWith(".")) return name.toLowerCase().endsWith(allowed);
    if (allowed.endsWith("/*")) {
      return type.toLowerCase().startsWith(allowed.slice(0, -1));
    }
    return type.toLowerCase() === allowed;
  });
}

/** Why the chosen files can't be sent, or nothing when they can. */
export function refusal(
  files: readonly ChosenFile[],
  {
    accept,
    maxBytes,
    maxFiles,
  }: Partial<Pick<FileUploadProps, "accept" | "maxBytes" | "maxFiles">>,
): string | undefined {
  if (maxFiles !== undefined && files.length > maxFiles) {
    return `Those are ${files.length} files. Choose up to ${maxFiles}.`;
  }
  for (const file of files) {
    const called = file.name ?? "That file";
    if (file.size === 0) return `${called} is empty. Choose another file.`;
    if (accept !== undefined && !accepts(accept, file)) {
      return `${called} isn't a type of file you can upload here. Choose another file.`;
    }
  }
  const bytes = files.reduce((total, file) => total + file.size, 0);
  if (maxBytes === undefined || bytes <= maxBytes) return undefined;
  const size = sizeInMegabytes(bytes);
  const limit = limitInMegabytes(maxBytes);
  return files.length === 1
    ? `That file is ${size} MB. Choose one up to ${limit} MB.`
    : `Those files are ${size} MB together. Choose up to ${limit} MB.`;
}

/**
 * Opens the file picker; choosing files submits the form. The form has no box
 * of its own: put it in a wrapping flex row, where the message gets its own line.
 */
export function FileUpload({
  action,
  name,
  accept,
  label,
  busy,
  multiple,
  maxBytes,
  maxFiles,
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
        multiple={multiple}
        aria-label={label}
        className="hidden"
        onChange={(event) => {
          const { form } = event.currentTarget;
          const files = Array.from(event.currentTarget.files ?? []);
          // Clearing the choice is also a change.
          if (files.length === 0) return;
          const refused = refusal(files, { accept, maxBytes, maxFiles });
          if (refused) {
            setError(refused);
            // Choosing the same files again is then a change too.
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
