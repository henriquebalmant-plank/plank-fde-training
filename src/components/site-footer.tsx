import Link from "next/link";

import { customer } from "@/lib/customer";

// No copyright year: a live `new Date()` would stop Cache Components from
// prerendering every page, and a hard-coded year goes stale.
export function SiteFooter() {
  return (
    <footer className="border-t">
      <div className="mx-auto flex w-full max-w-5xl flex-col gap-2 px-4 py-6 text-sm text-muted-foreground sm:flex-row sm:items-center sm:justify-between sm:px-6">
        <p>{customer.assistant}, an enterprise workflow platform.</p>
        <nav aria-label="Footer" className="flex gap-4">
          <Link href="/settings" className="hover:text-foreground">
            Settings
          </Link>
          {/* A Route Handler, not a page: plain <a> so it is never prefetched. */}
          <a href="/api/health" className="hover:text-foreground">
            Health
          </a>
        </nav>
      </div>
    </footer>
  );
}
