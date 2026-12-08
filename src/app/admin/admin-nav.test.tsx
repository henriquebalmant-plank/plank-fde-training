import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test, vi } from "vitest";

import { AdminNav } from "@/app/admin/admin-nav";

const pathname = vi.hoisted(() => ({ current: "/admin" }));

vi.mock("next/navigation", () => ({
  usePathname: () => pathname.current,
}));

describe("AdminNav", () => {
  test("marks the overview as the current page on /admin", () => {
    pathname.current = "/admin";
    const html = renderToStaticMarkup(<AdminNav />);

    const overview = html.match(/<a [^>]*href="\/admin"[^>]*>/)?.[0];

    expect(overview).toContain('aria-current="page"');
  });

  test("marks nothing as current on a page outside the nav", () => {
    pathname.current = "/admin/unknown";
    const html = renderToStaticMarkup(<AdminNav />);

    expect(html).toContain('href="/admin"');
    expect(html).not.toContain("aria-current");
  });
});
