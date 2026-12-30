import { Suspense } from "react";
import type { Metadata } from "next";

import { signOut } from "@/app/sign-in/actions";
import { PendingButton } from "@/components/pending-button";
import { currentSession, currentUser } from "@/lib/current-user";
import { customer } from "@/lib/customer";
import { listMemories } from "@/lib/memory";
import { ownerOf, visitorId } from "@/lib/visitor";

import { Memories, MemoriesHeader } from "./memories";

export const metadata: Metadata = {
  title: "Settings",
  description: `What ${customer.assistant} remembers about you, and how to make it forget.`,
};

// UTC so the date doesn't depend on the server's time zone.
const dateFormat = new Intl.DateTimeFormat("en-GB", {
  dateStyle: "medium",
  timeZone: "UTC",
});

// Public: anyone can see and forget what the assistant keeps about them, by
// their user when signed in and by their browser when not. The headings are in
// the static shell. The facts belong to one person, so they are read per
// request, behind the Suspense boundary (Cache Components).
export default function SettingsPage() {
  return (
    <main className="mx-auto flex w-full max-w-5xl flex-col gap-6 px-4 pt-5 pb-8 sm:gap-7 sm:px-6 sm:pt-8 sm:pb-12">
      <h1 className="text-2xl font-semibold tracking-tight">Settings</h1>
      <Suspense fallback={null}>
        <Account />
      </Suspense>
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

/** Who is signed in, or nothing: the header has the link to sign in. */
async function Account() {
  const session = await currentSession();
  if (!session) return null;
  const { user, expiresAt } = session;
  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <p>
        Signed in as{" "}
        <span className="font-semibold wrap-anywhere">{user.name}</span>,{" "}
        {user.role}
        {expiresAt && (
          <>
            , until{" "}
            <span className="whitespace-nowrap">
              {dateFormat.format(expiresAt)}
            </span>
          </>
        )}
        .
      </p>
      <form action={signOut}>
        <PendingButton
          busy="Signing out…"
          variant="outline"
          className="h-11 rounded-[10px] border-[#a1a1a1] px-4.5 text-[15px]"
        >
          Sign out
        </PendingButton>
      </form>
    </div>
  );
}

async function VisitorMemories() {
  const owner = ownerOf(await currentUser(), await visitorId());
  return <Memories memories={owner ? await listMemories(owner) : []} />;
}
