import type { Metadata } from "next";
import { Suspense } from "react";

import { SESSION_DAYS } from "@/lib/auth";
import { customer } from "@/lib/customer";
import { safeNext } from "@/lib/next-path";
import { pageLabel } from "@/lib/pages";

import { SignInForm } from "./sign-in-form";

export const metadata: Metadata = {
  title: "Sign in",
  description: `Sign in to ${customer.assistant} with your key.`,
};

// Public. The page to come back to is in the address, so it is read per request.
export default function SignInPage({ searchParams }: PageProps<"/sign-in">) {
  return (
    <main className="mx-auto flex w-full max-w-[432px] flex-col gap-6 px-4 pt-10 pb-12 sm:px-6 sm:pt-22">
      <Suspense fallback={<SignIn />}>
        {searchParams.then(({ next }) => (
          <SignIn next={typeof next === "string" ? next : undefined} />
        ))}
      </Suspense>
      <p className="border-t pt-4 text-sm/5.25 text-muted-foreground">
        An admin gives you a key. You stay signed in on this browser for{" "}
        {SESSION_DAYS} days. The chat and the policies need no key.
      </p>
    </main>
  );
}

function SignIn({ next }: { next?: string }) {
  const path = safeNext(next);
  // Only the site's own name for the page, never text from the address.
  const label = pageLabel(new URL(path, "http://workbot.invalid").pathname);
  return (
    <>
      <div className="flex flex-col gap-2">
        <h1 className="text-[28px]/8.5 font-semibold tracking-tight">
          Sign in
        </h1>
        {label && (
          <p className="text-[15px]/5.5 text-muted-foreground">
            You need to sign in to open{" "}
            <span className="font-medium text-foreground">{label}</span>.
          </p>
        )}
      </div>
      <SignInForm next={path === "/" ? undefined : path} />
    </>
  );
}
