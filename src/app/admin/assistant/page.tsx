import type { Metadata } from "next";

import { Chat } from "@/components/chat/chat";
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
        <Chat id="admin-assistant" assistant={customer.assistant} />
      </section>
    </>
  );
}
