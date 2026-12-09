import Link from "next/link";

import { buttonVariants } from "@/components/ui/button";

export function SiteHeader() {
  return (
    <header className="border-b">
      <div className="mx-auto flex h-14 w-full max-w-5xl items-center justify-between px-4 sm:px-6">
        <Link href="/" className="text-base font-semibold tracking-tight">
          WorkBot
        </Link>
        <nav className="flex items-center gap-1">
          <Link
            href="/requests"
            className={buttonVariants({ variant: "ghost", size: "sm" })}
          >
            Requests
          </Link>
          <Link
            href="/policies"
            className={buttonVariants({ variant: "ghost", size: "sm" })}
          >
            Policies
          </Link>
          <Link
            href="/admin"
            className={buttonVariants({ variant: "ghost", size: "sm" })}
          >
            Admin
          </Link>
          <Link
            href="/admin/settings"
            className={buttonVariants({ variant: "ghost", size: "sm" })}
          >
            Settings
          </Link>
        </nav>
      </div>
    </header>
  );
}
