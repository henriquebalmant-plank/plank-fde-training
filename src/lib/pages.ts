// The links in the header and in the admin console, with the role each page
// needs. A link shows only to a role that can open its page. The page checks
// again. Client Components load this file.
import { CUSTOMER_PAGES, EMPLOYEE_PAGES } from "@/generated/pages";
import type { Role } from "@/lib/roles";

export type PageLink = {
  href: string;
  label: string;
  access: Role;
  /** Left out of the header on phones, where all of them don't fit. */
  wide?: boolean;
};

export const MAIN_PAGES: readonly PageLink[] = [
  { href: "/chat", label: "Chat", access: "public" },
  // The landing page links to both.
  { href: "/voice", label: "Voice", access: "agent", wide: true },
  { href: "/dashboards", label: "Dashboards", access: "viewer", wide: true },
  { href: "/requests", label: "Requests", access: "viewer" },
  { href: "/policies", label: "Policies", access: "public" },
  // Entities for customers (pnpm generate).
  ...CUSTOMER_PAGES.map((page): PageLink => ({
    ...page,
    access: "public",
    wide: true,
  })),
  { href: "/admin", label: "Admin", access: "viewer" },
  // The footer links to it.
  { href: "/settings", label: "Settings", access: "public", wide: true },
];

export const ADMIN_PAGES: readonly PageLink[] = [
  { href: "/admin", label: "Overview", access: "viewer" },
  { href: "/admin/inbox", label: "Inbox", access: "viewer" },
  { href: "/admin/tickets", label: "Tickets", access: "viewer" },
  { href: "/admin/traces", label: "Traces", access: "viewer" },
  { href: "/admin/evals", label: "Evals", access: "viewer" },
  { href: "/admin/prompts", label: "Prompts", access: "admin" },
  { href: "/admin/assistant", label: "Assistant", access: "viewer" },
  // Entities for employees (pnpm generate).
  ...EMPLOYEE_PAGES.map((page): PageLink => ({ ...page, access: "viewer" })),
  { href: "/admin/users", label: "Users", access: "admin" },
  { href: "/admin/settings", label: "Settings", access: "viewer" },
];

/** Whether the path is the page itself or one below it. */
export const isUnder = (pathname: string, href: string) =>
  pathname === href || pathname.startsWith(`${href}/`);

/** Whether the path belongs to employees, so that a stranger must sign in. */
export const isEmployeePath = (pathname: string) =>
  MAIN_PAGES.some(
    ({ href, access }) => access !== "public" && isUnder(pathname, href),
  );

/** What the links call the page, such as "Tickets" for /admin/tickets. */
export function pageLabel(pathname: string): string | undefined {
  return [...MAIN_PAGES, ...ADMIN_PAGES]
    .filter(({ href }) => isUnder(pathname, href))
    .sort((a, b) => b.href.length - a.href.length)[0]?.label;
}
