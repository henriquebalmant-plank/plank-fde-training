import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test, vi } from "vitest";

import { SiteHeader } from "@/components/site-header";
import { SiteHeaderNav } from "@/components/site-header-nav";
import type { Role } from "@/lib/roles";

const pathname = vi.hoisted(() => ({ current: "/" }));

vi.mock("next/navigation", () => ({
  usePathname: () => pathname.current,
}));

function render(path: string, role: Role = "admin") {
  pathname.current = path;
  return renderToStaticMarkup(<SiteHeaderNav role={role} />);
}

const hrefs = (html: string) => links(html).map(({ href }) => href);

function links(html: string) {
  return [...html.matchAll(/<a [^>]*>/g)].map(([tag]) => ({
    href: tag.match(/href="([^"]*)"/)?.[1],
    current: tag.includes('aria-current="page"'),
    tag,
  }));
}

describe("SiteHeader", () => {
  test("shows the product name, and the links for everyone until the role is known", () => {
    const html = renderToStaticMarkup(<SiteHeader />);

    expect(html).toContain("WorkBot");
    expect(hrefs(html)).toEqual(["/", "/chat", "/policies", "/settings"]);
  });

  const viewer = ["/chat", "/dashboards", "/requests", "/policies", "/admin"];
  const agent = ["/chat", "/voice", ...viewer.slice(1)];
  test.each<[Role, string[]]>([
    ["public", ["/chat", "/policies", "/settings", "/sign-in"]],
    ["viewer", [...viewer, "/settings"]],
    ["agent", [...agent, "/settings"]],
    ["admin", [...agent, "/settings"]],
  ])("gives %s the links it can open", (role, expected) => {
    expect(hrefs(render("/", role))).toEqual(expected);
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
