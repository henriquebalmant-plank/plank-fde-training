import type { ReactNode } from "react";
import Link from "next/link";
import { cn } from "cn";

import { buttonVariants } from "@/components/ui/button";
import { customer } from "@/lib/customer";
import { MEMORY_KINDS, type Memory, type MemoryKind } from "@/lib/memory";

import { ForgetAll } from "./forget-all";
import { MemoryRow } from "./memory-row";

const KIND_LABELS: Record<MemoryKind, string> = {
  preference: "Preferences",
  entity: "People and systems",
  case: "Cases",
};

/** The section's heading, with room for an action beside it. */
export function MemoriesHeader({ children }: { children?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-4">
      <div className="max-w-[560px]">
        <h2 className="text-[28px] leading-[1.15] font-semibold tracking-tight">
          What {customer.assistant} remembers
        </h2>
        <p className="mt-2 text-[#595959]">
          Facts {customer.assistant} picked up from your chats in this browser.
          New conversations use them.
        </p>
      </div>
      {children}
    </div>
  );
}

/**
 * How many facts are left, for screen readers: a forgotten row disappears
 * without a word. Keep it first in both branches of Memories, so that React
 * keeps the element and its new text is announced.
 */
function MemoryCount({ count }: { count: number }) {
  const facts =
    count === 0 ? "nothing" : `${count} ${count === 1 ? "fact" : "facts"}`;
  return (
    <p role="status" className="sr-only">
      {customer.assistant} remembers {facts}.
    </p>
  );
}

/** Every fact grouped by kind, or how to get the first one. */
export function Memories({ memories }: { memories: Memory[] }) {
  if (memories.length === 0) {
    return (
      <>
        <MemoryCount count={0} />
        <MemoriesHeader />
        <div className="border-t border-[#a3a3a3] pt-6">
          <p className="text-lg font-semibold">Nothing yet</p>
          <p className="mt-1.5 mb-4 max-w-[560px] text-[#595959]">
            Tell {customer.assistant} your team or how you like your answers,
            and it will show up here.
          </p>
          <Link
            href="/chat"
            className={cn(
              buttonVariants(),
              "h-11 bg-chat-accent px-4.5 font-semibold text-white hover:bg-chat-accent/90",
            )}
          >
            Open the chat
          </Link>
        </div>
      </>
    );
  }

  const groups = MEMORY_KINDS.map((kind) => ({
    kind,
    items: memories.filter((memory) => memory.kind === kind),
  })).filter(({ items }) => items.length > 0);

  return (
    <>
      <MemoryCount count={memories.length} />
      <MemoriesHeader>
        <ForgetAll count={memories.length} />
      </MemoriesHeader>
      {groups.map(({ kind, items }) => (
        <section
          key={kind}
          aria-labelledby={`memories-${kind}`}
          className="grid gap-1 border-t border-[#a3a3a3] pt-3 sm:grid-cols-[200px_minmax(0,1fr)] sm:gap-6"
        >
          <h3 id={`memories-${kind}`} className="font-semibold sm:pt-3.5">
            {KIND_LABELS[kind]}
          </h3>
          <ul>
            {items.map((memory) => (
              <MemoryRow key={memory.id} memory={memory} />
            ))}
          </ul>
        </section>
      ))}
    </>
  );
}
