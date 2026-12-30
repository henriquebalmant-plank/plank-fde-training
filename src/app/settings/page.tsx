import { Suspense } from "react";
import type { Metadata } from "next";

import { customer } from "@/lib/customer";
import { listMemories } from "@/lib/memory";
import { visitorId } from "@/lib/visitor";

import { Memories, MemoriesHeader } from "./memories";

export const metadata: Metadata = {
  title: "Settings",
  description: `What ${customer.assistant} remembers about you, and how to make it forget.`,
};

// The headings are in the static shell. The facts belong to one visitor, so
// they are read per request, behind the Suspense boundary (Cache Components).
export default function SettingsPage() {
  return (
    <main className="mx-auto flex w-full max-w-5xl flex-col gap-6 px-4 pt-5 pb-8 sm:gap-7 sm:px-6 sm:pt-8 sm:pb-12">
      <h1 className="text-2xl font-semibold tracking-tight">Settings</h1>
      <Suspense
        fallback={
          <>
            <MemoriesHeader />
            <p className="text-[#595959]">
              Loading what {customer.assistant} remembers…
            </p>
          </>
        }
      >
        <VisitorMemories />
      </Suspense>
    </main>
  );
}

async function VisitorMemories() {
  const visitor = await visitorId();
  return <Memories memories={visitor ? await listMemories(visitor) : []} />;
}
