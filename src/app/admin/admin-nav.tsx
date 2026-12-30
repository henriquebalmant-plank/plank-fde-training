"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "cn";

import { buttonVariants } from "@/components/ui/button";
import { ADMIN_PAGES, isUnder } from "@/lib/pages";
import { permits, type Role } from "@/lib/roles";

// The console root is current only on itself; any other item is also
// current on the pages below it.
const isCurrent = (pathname: string, href: string) =>
  href === "/admin" ? pathname === href : isUnder(pathname, href);

/** The console's pages that this role can open. */
export function AdminNav({ role }: { role: Role }) {
  const pathname = usePathname();

  return (
    <nav aria-label="Admin">
      <ul className="flex flex-wrap gap-1 md:flex-col">
        {ADMIN_PAGES.filter(({ access }) => permits(role, access)).map(
          ({ href, label }) => (
            <li key={href}>
              <Link
                href={href}
                aria-current={isCurrent(pathname, href) ? "page" : undefined}
                className={cn(
                  buttonVariants({ variant: "ghost" }),
                  "h-11 w-full justify-start text-muted-foreground aria-[current=page]:bg-muted aria-[current=page]:text-foreground",
                )}
              >
                {label}
              </Link>
            </li>
          ),
        )}
      </ul>
    </nav>
  );
}
