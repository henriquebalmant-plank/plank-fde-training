import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test } from "vitest";

import { SiteHeader } from "@/components/site-header";

describe("SiteHeader", () => {
  test("shows the product name and links home, to requests and to settings", () => {
    const html = renderToStaticMarkup(<SiteHeader />);

    expect(html).toContain("WorkBot");
    expect(html).toContain('href="/"');
    expect(html).toContain('href="/requests"');
    expect(html).toContain('href="/settings"');
  });
});
