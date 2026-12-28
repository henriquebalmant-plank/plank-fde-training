import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test, vi } from "vitest";

import RootLayout, { metadata } from "@/app/layout";

// next/font only works inside the Next.js compiler, and Vitest can't load the
// Tailwind stylesheet.
vi.mock("next/font/google", () => ({
  Inter: () => ({ variable: "font-inter" }),
}));
vi.mock("./globals.css", () => ({}));

describe("RootLayout", () => {
  test("describes the page for link previews", () => {
    expect(metadata.title).toBe("WorkBot | One tracked workflow for your team");
    expect(metadata.description).toBe(
      "WorkBot turns your team's requests, policies and approvals into one tracked workflow.",
    );
    expect(metadata.openGraph).toMatchObject({
      siteName: "WorkBot",
      type: "website",
      title: metadata.title,
      description: metadata.description,
    });
  });

  test("uses a summary card without an image", () => {
    expect(metadata.twitter).toMatchObject({ card: "summary" });
    expect(metadata.twitter?.images).toBeUndefined();
    expect(metadata.openGraph?.images).toBeUndefined();
  });

  test("sets the page language", () => {
    const html = renderToStaticMarkup(
      <RootLayout params={Promise.resolve({})}>Content</RootLayout>,
    );

    expect(html).toContain('<html lang="en"');
  });
});
