import type { Metadata } from "next";
import Link from "next/link";

import { buttonVariants } from "@/components/ui/button";

export const metadata: Metadata = {
  title: "Not allowed",
};

/** Shown when requireUser finds a role that is too low. */
export default function Forbidden() {
  return (
    <main className="mx-auto flex w-full max-w-5xl flex-1 flex-col justify-center px-4 py-16 sm:px-6">
      <p className="text-sm font-medium text-muted-foreground">403</p>
      <h1 className="mt-2 text-3xl font-bold tracking-tight">Not allowed</h1>
      <p className="mt-4 max-w-xl text-base leading-7 text-muted-foreground">
        Your role can&apos;t do this. An admin can add you with another one.
      </p>
      <div className="mt-8">
        <Link href="/" className={buttonVariants({ size: "lg" })}>
          Back to home
        </Link>
      </div>
    </main>
  );
}
