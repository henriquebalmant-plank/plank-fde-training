import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test } from "vitest";

import Home from "@/app/page";
import { config } from "@/lib/config";

describe("Home", () => {
  test("states the product, lists three capabilities and links to the app", () => {
    const html = renderToStaticMarkup(<Home />);

    expect(html).toContain("WorkBot");
    expect(html).toContain(
      "WorkBot turns your team&#x27;s requests, policies and approvals into one tracked workflow.",
    );
    expect(html.match(/<li /g)).toHaveLength(3);
    expect(html).toContain("File and track requests");
    expect(html).toContain("Filter and change status");
    expect(html).toContain("Company policies in one place");
    expect(html).toContain(`href="${config.appUrl}"`);
  });
});
