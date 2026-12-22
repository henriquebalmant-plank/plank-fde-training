"use client";

import { useActionState } from "react";

import { PendingButton } from "@/components/pending-button";
import { Input } from "@/components/ui/input";
import { MAX_QUESTION, type RecordingAnswer } from "@/lib/recording-model";

type RecordingQuestionProps = {
  /** Answers the question in the form's `question` field. */
  ask: (
    state: RecordingAnswer | undefined,
    formData: FormData,
  ) => Promise<RecordingAnswer | undefined>;
};

/** A question box that shows the last question with its answer above it. */
export function RecordingQuestion({ ask }: RecordingQuestionProps) {
  const [last, action] = useActionState(ask, undefined);
  return (
    <>
      <div role="status" className="empty:hidden">
        {last && (
          <div className="flex flex-col gap-1 rounded-[10px] bg-muted px-4 py-3.5 wrap-anywhere">
            <strong className="font-semibold">{last.question}</strong>
            <span className="whitespace-pre-wrap">{last.answer}</span>
          </div>
        )}
      </div>
      <form action={action} className="flex flex-wrap gap-2">
        <Input
          name="question"
          required
          maxLength={MAX_QUESTION}
          autoComplete="off"
          aria-label="Question about this recording"
          placeholder="Ask about this recording"
          className="h-11 w-auto flex-[1_1_220px] rounded-[10px] border-ring px-3 md:text-base"
        />
        <PendingButton
          variant="outline"
          busy="Answering…"
          className="h-11 rounded-[10px] px-4.5 text-[15px]"
        >
          Ask
        </PendingButton>
      </form>
    </>
  );
}
