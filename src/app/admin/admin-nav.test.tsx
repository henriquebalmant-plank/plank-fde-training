import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test, vi } from "vitest";

import { AdminNav } from "@/app/admin/admin-nav";
import { EMPLOYEE_PAGES } from "@/generated/pages";

const pathname = vi.hoisted(() => ({ current: "/admin" }));

vi.mock("next/navigation", () => ({
  usePathname: () => pathname.current,
}));

describe("AdminNav", () => {
  test("marks the overview as the current page on /admin", () => {
    pathname.current = "/admin";
    const html = renderToStaticMarkup(<AdminNav role="admin" />);

    const overview = html.match(/<a [^>]*href="\/admin"[^>]*>/)?.[0];

    expect(overview).toContain('aria-current="page"');
  });

  test("marks settings, not the overview, as current on /admin/settings", () => {
    pathname.current = "/admin/settings";
    const html = renderToStaticMarkup(<AdminNav role="admin" />);

    const overview = html.match(/<a [^>]*href="\/admin"[^>]*>/)?.[0];
    const settings = html.match(/<a [^>]*href="\/admin\/settings"[^>]*>/)?.[0];

    expect(settings).toContain('aria-current="page"');
    expect(overview).toBeDefined();
    expect(overview).not.toContain("aria-current");
  });

  test("links to the assistant and marks only it on /admin/assistant", () => {
    pathname.current = "/admin/assistant";
    const html = renderToStaticMarkup(<AdminNav role="admin" />);

    const assistant = html.match(
      /<a [^>]*href="\/admin\/assistant"[^>]*>/,
    )?.[0];

    expect(assistant).toContain('aria-current="page"');
    expect(html.match(/aria-current/g)).toHaveLength(1);
  });

  test("links to the inbox after the overview and marks only it", () => {
    pathname.current = "/admin/inbox";
    const html = renderToStaticMarkup(<AdminNav role="admin" />);

    const links = [...html.matchAll(/<a [^>]*href="([^"]+)"[^>]*>/g)];

    expect(links.map(([, href]) => href).slice(0, 2)).toEqual([
      "/admin",
      "/admin/inbox",
    ]);
    expect(links[1][0]).toContain('aria-current="page"');
    expect(html.match(/aria-current/g)).toHaveLength(1);
  });

  test("links to the tickets after the inbox and marks only them", () => {
    pathname.current = "/admin/tickets";
    const html = renderToStaticMarkup(<AdminNav role="admin" />);

    const links = [...html.matchAll(/<a [^>]*href="([^"]+)"[^>]*>/g)];

    expect(links.map(([, href]) => href).slice(1, 3)).toEqual([
      "/admin/inbox",
      "/admin/tickets",
    ]);
    expect(links[2][0]).toContain('aria-current="page"');
    expect(html.match(/aria-current/g)).toHaveLength(1);
  });

  test("links to the traces after the tickets and marks only them", () => {
    pathname.current = "/admin/traces";
    const html = renderToStaticMarkup(<AdminNav role="admin" />);

    const links = [...html.matchAll(/<a [^>]*href="([^"]+)"[^>]*>/g)];

    expect(links.map(([, href]) => href).slice(2, 4)).toEqual([
      "/admin/tickets",
      "/admin/traces",
    ]);
    expect(links[3][0]).toContain('aria-current="page"');
    expect(html.match(/aria-current/g)).toHaveLength(1);
  });

  test("links to the evals after the traces and marks only them", () => {
    pathname.current = "/admin/evals";
    const html = renderToStaticMarkup(<AdminNav role="admin" />);

    const links = [...html.matchAll(/<a [^>]*href="([^"]+)"[^>]*>/g)];

    expect(links.map(([, href]) => href).slice(3, 5)).toEqual([
      "/admin/traces",
      "/admin/evals",
    ]);
    expect(links[4][0]).toContain('aria-current="page"');
    expect(html.match(/aria-current/g)).toHaveLength(1);
  });

  test("links to the prompts after the evals and marks only them", () => {
    pathname.current = "/admin/prompts";
    const html = renderToStaticMarkup(<AdminNav role="admin" />);

    const links = [...html.matchAll(/<a [^>]*href="([^"]+)"[^>]*>/g)];

    expect(links.map(([, href]) => href).slice(4, 6)).toEqual([
      "/admin/evals",
      "/admin/prompts",
    ]);
    expect(links[5][0]).toContain('aria-current="page"');
    expect(html.match(/aria-current/g)).toHaveLength(1);
  });

  test("links to every generated page, just before the users and the settings", () => {
    const html = renderToStaticMarkup(<AdminNav role="admin" />);

    const hrefs = [...html.matchAll(/ href="([^"]+)"/g)].map(
      ([, href]) => href,
    );

    expect(hrefs.slice(-EMPLOYEE_PAGES.length - 2)).toEqual([
      ...EMPLOYEE_PAGES.map(({ href }) => href),
      "/admin/users",
      "/admin/settings",
    ]);
  });

  test("leaves the prompts and the users to admins", () => {
    const html = renderToStaticMarkup(<AdminNav role="agent" />);

    expect(html).toContain('href="/admin/inbox"');
    expect(html).not.toContain('href="/admin/prompts"');
    expect(html).not.toContain('href="/admin/users"');
  });

  test("marks nothing as current on a page outside the nav", () => {
    pathname.current = "/admin/unknown";
    const html = renderToStaticMarkup(<AdminNav role="admin" />);

    expect(html).toContain('href="/admin"');
    expect(html).not.toContain("aria-current");
  });
});
