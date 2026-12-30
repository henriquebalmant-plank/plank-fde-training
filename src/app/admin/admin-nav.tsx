"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "cn";

import { buttonVariants } from "@/components/ui/button";
import { EMPLOYEE_PAGES } from "@/generated/pages";

// One line per admin page. Entities bring their own (pnpm generate).
const items = [
  { href: "/admin", label: "Overview" },
  { href: "/admin/inbox", label: "Inbox" },
  { href: "/admin/tickets", label: "Tickets" },
  { href: "/admin/traces", label: "Traces" },
  { href: "/admin/evals", label: "Evals" },
  { href: "/admin/prompts", label: "Prompts" },
  { href: "/admin/assistant", label: "Assistant" },
  ...EMPLOYEE_PAGES,
  { href: "/admin/settings", label: "Settings" },
];

// The console root is current only on itself; any other item is also
// current on the pages below it.
function isCurrent(pathname: string, href: string) {
  if (pathname === href) return true;
  return href !== "/admin" && pathname.startsWith(`${href}/`);
}

export function AdminNav() {
  const pathname = usePathname();

  return (
    <nav aria-label="Admin">
      <ul className="flex flex-wrap gap-1 md:flex-col">
        {items.map(({ href, label }) => (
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
        ))}
      </ul>
    </nav>
  );
}
