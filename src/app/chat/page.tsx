import { Suspense } from "react";
import type { Metadata } from "next";

import { Conversations } from "./conversations";

import { customer } from "@/lib/customer";

export const metadata: Metadata = {
  title: "Chat",
  description: `Ask ${customer.assistant} a question and come back to earlier conversations.`,
};

// The chat fills the window below the 3.5rem header and its 1px border, so the
// composer stays in view and the footer sits just past the fold. Conversations
// stops the prerender with io(), so the static shell ships the fallback.
export default function ChatPage() {
  return (
    <main className="mx-auto flex h-[calc(100dvh-3.5rem-1px)] min-h-96 w-full max-w-5xl flex-col px-4 pt-3 pb-6 sm:px-6 md:pt-6">
      <Suspense
        fallback={<p className="text-muted-foreground">Loading chat…</p>}
      >
        <Conversations assistant={customer.assistant} />
      </Suspense>
    </main>
  );
}
