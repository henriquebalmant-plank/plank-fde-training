import type { Metadata } from "next";
import Link from "next/link";
import { cn } from "cn";
import { Suspense } from "react";

import { buttonVariants } from "@/components/ui/button";
import { shownRole } from "@/lib/current-user";
import { customer } from "@/lib/customer";
import { permits } from "@/lib/roles";

export const metadata: Metadata = {
  title: { absolute: `${customer.assistant} | Enterprise workflow platform` },
};

export default function Home() {
  return (
    <main className="mx-auto flex w-full max-w-5xl flex-1 flex-col justify-center px-4 py-16 sm:px-6">
      <div className="max-w-2xl">
        <h1 className="text-3xl font-bold tracking-tight sm:text-5xl">
          {customer.assistant}
        </h1>
        <p className="mt-4 text-base leading-7 text-muted-foreground sm:text-lg">
          {customer.assistant} is an enterprise workflow platform. It gives
          teams one place to define, run and track the requests, approvals and
          hand-offs behind their daily operations, so work keeps moving without
          anyone chasing it by email or chat.
        </p>
        {/* cn drops the base border-transparent, which would hide the outline. */}
        <div className="mt-8 flex flex-col gap-3 sm:flex-row">
          <Link href="/chat" className={buttonVariants({ size: "lg" })}>
            Chat
          </Link>
          <Suspense fallback={null}>
            <EmployeeLinks />
          </Suspense>
          <Link
            href="/settings"
            className={cn(buttonVariants({ variant: "outline", size: "lg" }))}
          >
            Settings
          </Link>
          {/* A Route Handler, not a page: plain <a> so it is never prefetched. */}
          <a
            href="/api/health"
            className={cn(buttonVariants({ variant: "outline", size: "lg" }))}
          >
            Health check
          </a>
        </div>
      </div>
    </main>
  );
}

/** The header has no room for these on phones. */
async function EmployeeLinks() {
  const role = await shownRole();
  return (
    <>
      {permits(role, "agent") && (
        <Link
          href="/voice"
          className={cn(buttonVariants({ variant: "outline", size: "lg" }))}
        >
          Voice
        </Link>
      )}
      {permits(role, "viewer") && (
        <Link
          href="/dashboards"
          className={cn(buttonVariants({ variant: "outline", size: "lg" }))}
        >
          Dashboards
        </Link>
      )}
    </>
  );
}
