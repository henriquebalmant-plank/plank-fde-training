import Link from "next/link";
import { Suspense } from "react";

import { SiteHeaderLinks, SiteHeaderNav } from "@/components/site-header-nav";
import { shownRole } from "@/lib/current-user";
import { customer } from "@/lib/customer";

export function SiteHeader() {
  return (
    <header className="border-b">
      <div className="mx-auto flex min-h-14 w-full max-w-5xl flex-wrap items-center justify-between px-4 sm:px-6">
        <Link href="/" className="text-base font-semibold tracking-tight">
          {customer.assistant}
        </Link>
        {/* Who is signed in isn't known at build time, so the static shell has
            the links that everyone can open. */}
        <Suspense fallback={<SiteHeaderLinks />}>
          <Nav />
        </Suspense>
      </div>
    </header>
  );
}

async function Nav() {
  const role = await shownRole();
  return <SiteHeaderNav role={role} />;
}
