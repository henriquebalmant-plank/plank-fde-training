import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test, vi } from "vitest";

import { SiteHeader } from "@/components/site-header";

const pathname = vi.hoisted(() => ({ current: "/" }));

vi.mock("next/navigation", () => ({
  usePathname: () => pathname.current,
}));

function render(path: string) {
  pathname.current = path;
  return renderToStaticMarkup(<SiteHeader />);
}

function links(html: string) {
  return [...html.matchAll(/<a [^>]*>/g)].map(([tag]) => ({
    href: tag.match(/href="([^"]*)"/)?.[1],
    current: tag.includes('aria-current="page"'),
    tag,
  }));
}

describe("SiteHeader", () => {
  test("shows the product name and links home, then to chat first", () => {
    const html = render("/");

    expect(html).toContain("WorkBot");
    expect(links(html).map(({ href }) => href)).toEqual([
      "/",
      "/chat",
      "/voice",
      "/dashboards",
      "/requests",
      "/policies",
      "/admin",
      "/settings",
    ]);
  });

  test.each([
    ["/chat", ["/chat"]],
    ["/voice", ["/voice"]],
    ["/dashboards", ["/dashboards"]],
    ["/requests/42", ["/requests"]],
    ["/admin/assistant", ["/admin"]],
    ["/admin/settings", ["/admin"]],
    ["/settings", ["/settings"]],
    ["/", []],
    ["/chatter", []],
  ])("on %s marks %j as current", (path, expected) => {
    const current = links(render(path)).filter((link) => link.current);

    expect(current.map(({ href }) => href)).toEqual(expected);
  });

  test("hides only Voice, Dashboards and Settings on phones", () => {
    const hidden = links(render("/")).filter(({ tag }) =>
      tag.includes("max-sm:hidden"),
    );

    expect(hidden.map(({ href }) => href)).toEqual([
      "/voice",
      "/dashboards",
      "/settings",
    ]);
  });
});
