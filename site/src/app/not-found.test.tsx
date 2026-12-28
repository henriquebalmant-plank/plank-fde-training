import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test } from "vitest";

import NotFound, { metadata } from "@/app/not-found";

describe("NotFound", () => {
  test("says the page doesn't exist and links home", () => {
    const html = renderToStaticMarkup(<NotFound />);

    expect(html.match(/<h1/g)).toHaveLength(1);
    expect(html).toContain("Page not found");
    expect(html).toContain('href="/"');
  });

  test("sets its own title", () => {
    expect(metadata.title).toContain("Page not found");
    expect(metadata.title).toContain("WorkBot");
  });
});
