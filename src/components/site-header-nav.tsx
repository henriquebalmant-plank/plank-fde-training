"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "cn";

import { buttonVariants } from "@/components/ui/button";
import { CUSTOMER_PAGES } from "@/generated/pages";

const items = [
  { href: "/chat", label: "Chat" },
  // Hidden on phones, where seven links don't fit; the landing page links to
  // both.
  { href: "/voice", label: "Voice", className: "max-sm:hidden" },
  { href: "/dashboards", label: "Dashboards", className: "max-sm:hidden" },
  { href: "/requests", label: "Requests" },
  { href: "/policies", label: "Policies" },
  // Entities for customers (pnpm generate).
  ...CUSTOMER_PAGES.map((page) => ({ ...page, className: "max-sm:hidden" })),
  { href: "/admin", label: "Admin" },
  // Hidden on phones too; the footer links to it.
  { href: "/settings", label: "Settings", className: "max-sm:hidden" },
];

/** The link to the page's section, so /admin/settings marks Admin. */
function currentHref(pathname: string) {
  return items.find(
    ({ href }) => pathname === href || pathname.startsWith(`${href}/`),
  )?.href;
}

export function SiteHeaderNav() {
  return <SiteHeaderLinks current={currentHref(usePathname())} />;
}

// Also the fallback while the path isn't known, with nothing marked.
export function SiteHeaderLinks({ current }: { current?: string }) {
  return (
    <nav aria-label="Main" className="flex items-center max-sm:-mr-2 sm:gap-1">
      {items.map(({ href, label, className }) => (
        <Link
          key={href}
          href={href}
          aria-current={href === current ? "page" : undefined}
          className={cn(
            buttonVariants({ variant: "ghost" }),
            "text-foreground/80 aria-[current=page]:text-foreground max-sm:h-11 max-sm:px-2 max-sm:underline-offset-6 max-sm:aria-[current=page]:underline sm:aria-[current=page]:bg-muted",
            className,
          )}
        >
          {label}
        </Link>
      ))}
    </nav>
  );
}
