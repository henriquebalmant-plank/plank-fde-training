import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test, vi } from "vitest";

import RootLayout from "@/app/layout";

vi.mock("next/font/google", () => ({
  Geist_Mono: () => ({ variable: "font-geist-mono" }),
  Inter: () => ({ variable: "font-inter" }),
}));

vi.mock("next/navigation", () => ({
  usePathname: () => "/",
}));

function render() {
  return renderToStaticMarkup(
    <RootLayout params={Promise.resolve({})}>
      <main>The page</main>
    </RootLayout>,
  );
}

describe("RootLayout", () => {
  test("starts with a link to the content", () => {
    const first = render().match(/<a [^>]*>/)?.[0];

    expect(first).toContain('href="#content"');
  });

  test("gives the link a target around the page", () => {
    const html = render();
    const target = html.match(/<div [^>]*id="content"[^>]*>/)?.[0];

    expect(target).toContain('tabindex="-1"');
    expect(html).toContain(`${target}<main>The page</main></div>`);
    expect(html.indexOf("</header>")).toBeLessThan(html.indexOf(`${target}`));
  });
});
