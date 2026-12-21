"use client";

import { useActionState } from "react";

import type { Memory } from "@/lib/memory";

import { forgetMemory } from "./actions";
import { ForgetButton } from "./forget-button";

// UTC so the server and the browser render the same date.
const dateFormat = new Intl.DateTimeFormat("en-US", {
  dateStyle: "medium",
  timeZone: "UTC",
});

/**
 * One fact with its Forget button. A plain form posting to a Server Action,
 * so it works before (or without) JavaScript.
 */
export function MemoryRow({
  memory: { id, text, createdAt },
}: {
  memory: Memory;
}) {
  const [{ failed }, formAction, pending] = useActionState(
    forgetMemory.bind(null, id),
    { failed: false },
  );
  const label = pending ? "Forgetting…" : failed ? "Try again" : "Forget";

  return (
    <li className="flex items-center justify-between gap-4 border-b py-3.5 last:border-b-0">
      <div className="min-w-0">
        <p className="wrap-anywhere">{text}</p>
        <p className="mt-0.5 text-[13px] text-[#595959]">
          Learned{" "}
          <time dateTime={createdAt}>
            {dateFormat.format(new Date(createdAt))}
          </time>
        </p>
        {failed && !pending && (
          <p role="alert" className="mt-1.5 text-sm text-chat-danger">
            Couldn&apos;t forget this. Nothing changed.
          </p>
        )}
      </div>
      <form action={formAction}>
        <ForgetButton
          type="submit"
          disabled={pending}
          aria-label={`${label}: ${text}`}
        >
          {label}
        </ForgetButton>
      </form>
    </li>
  );
}
