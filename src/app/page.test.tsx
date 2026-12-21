import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";

import Home from "@/app/page";

test("the landing page links to chat, dashboards, settings and the health check", () => {
  const html = renderToStaticMarkup(<Home />);

  expect(html).toContain('href="/chat"');
  expect(html).toContain('href="/dashboards"');
  expect(html).toContain('href="/admin/settings"');
  expect(html).toContain('href="/api/health"');
});
