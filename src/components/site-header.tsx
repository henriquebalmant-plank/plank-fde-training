import Link from "next/link";
import { Suspense } from "react";

import { SiteHeaderLinks, SiteHeaderNav } from "@/components/site-header-nav";
import { customer } from "@/lib/customer";

export function SiteHeader() {
  return (
    <header className="border-b">
      <div className="mx-auto flex min-h-14 w-full max-w-5xl flex-wrap items-center justify-between px-4 sm:px-6">
        <Link href="/" className="text-base font-semibold tracking-tight">
          {customer.assistant}
        </Link>
        {/* On /requests/[id] the path isn't known at build time, so the nav
            suspends there; the links still belong in the static shell. */}
        <Suspense fallback={<SiteHeaderLinks />}>
          <SiteHeaderNav />
        </Suspense>
      </div>
    </header>
  );
}
