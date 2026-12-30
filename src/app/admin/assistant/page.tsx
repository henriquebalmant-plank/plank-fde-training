import type { Metadata } from "next";
import { Suspense } from "react";

import { Chat } from "@/components/chat/chat";
import { requireUser } from "@/lib/current-user";
import { customer } from "@/lib/customer";

export const metadata: Metadata = {
  title: "Assistant",
  description: `Ask ${customer.assistant} a question from the admin console.`,
};

// A constant id of its own keeps this conversation apart from those on /chat.
// Without onMessages it isn't saved: a reload starts it again.
export default function AssistantPage() {
  return (
    <>
      <h1 className="text-2xl font-semibold tracking-tight">Assistant</h1>
      <section
        aria-label="Chat"
        className="mt-4 h-[600px] rounded-xl border p-4"
      >
        <Suspense
          fallback={<p className="text-muted-foreground">Loading chat…</p>}
        >
          <AssistantChat />
        </Suspense>
      </section>
    </>
  );
}

async function AssistantChat() {
  await requireUser("viewer");
  return <Chat id="admin-assistant" assistant={customer.assistant} />;
}
