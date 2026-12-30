"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "cn";

import { buttonVariants } from "@/components/ui/button";
import { isUnder, MAIN_PAGES, type PageLink } from "@/lib/pages";
import { permits, type Role } from "@/lib/roles";

const SIGN_IN: PageLink = {
  href: "/sign-in",
  label: "Sign in",
  access: "public",
};

/** The links this role can open, and Sign in for nobody signed in. */
export function SiteHeaderNav({ role }: { role: Role }) {
  const pathname = usePathname();
  const items = MAIN_PAGES.filter(({ access }) => permits(role, access));
  return (
    <SiteHeaderLinks
      items={role === "public" ? [...items, SIGN_IN] : items}
      pathname={pathname}
    />
  );
}

/**
 * Also the fallback while the role and the path aren't known: the links that
 * everyone has, with nothing marked.
 */
export function SiteHeaderLinks({
  items = MAIN_PAGES.filter(({ access }) => access === "public"),
  pathname = "",
}: {
  items?: readonly PageLink[];
  pathname?: string;
}) {
  // The link to the page's section, so /admin/settings marks Admin.
  const current = items.find(({ href }) => isUnder(pathname, href));
  return (
    <nav aria-label="Main" className="flex items-center max-sm:-mr-2 sm:gap-1">
      {items.map(({ href, label, wide }) => (
        <Link
          key={href}
          href={href}
          aria-current={href === current?.href ? "page" : undefined}
          className={cn(
            buttonVariants({ variant: "ghost" }),
            "text-foreground/80 aria-[current=page]:text-foreground max-sm:h-11 max-sm:px-2 max-sm:underline-offset-6 max-sm:aria-[current=page]:underline sm:aria-[current=page]:bg-muted",
            wide && "max-sm:hidden",
          )}
        >
          {label}
        </Link>
      ))}
    </nav>
  );
}
