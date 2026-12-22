"use client";

import { useRef } from "react";

import { PendingButton } from "@/components/pending-button";

type RecordingUploadProps = {
  /** Reads the video in the form's `recording` field. */
  attach: (formData: FormData) => Promise<void>;
};

/** Opens the file picker; choosing a video submits the form. */
export function RecordingUpload({ attach }: RecordingUploadProps) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <form action={attach}>
      <input
        ref={input}
        type="file"
        name="recording"
        accept="video/*"
        aria-label="Recording"
        className="hidden"
        onChange={(event) => {
          // Clearing the choice is also a change.
          if (!event.currentTarget.files?.length) return;
          // Through the form's action, so the button shows it is running.
          event.currentTarget.form?.requestSubmit();
        }}
      />
      <PendingButton
        type="button"
        busy="Reading the recording…"
        className="h-11 rounded-[10px] px-4.5 text-[15px]"
        onClick={() => input.current?.click()}
      >
        Attach a recording
      </PendingButton>
    </form>
  );
}
