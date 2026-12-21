"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "cn";

import { buttonVariants } from "@/components/ui/button";

const items = [
  { href: "/chat", label: "Chat" },
  // Hidden on phones, where six links don't fit; the landing page links to it.
  { href: "/dashboards", label: "Dashboards", className: "max-sm:hidden" },
  { href: "/requests", label: "Requests" },
  { href: "/policies", label: "Policies" },
  { href: "/admin", label: "Admin" },
  // Hidden on phones too; the console links to it.
  { href: "/admin/settings", label: "Settings", className: "max-sm:hidden" },
];

// The most specific link wins, so /admin/settings marks Settings, not Admin.
function currentHref(pathname: string) {
  return items
    .map(({ href }) => href)
    .filter((href) => pathname === href || pathname.startsWith(`${href}/`))
    .sort((a, b) => b.length - a.length)[0];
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
