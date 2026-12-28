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

// Runs the layout's inline script on a stand-in for `document`.
function runScript() {
  const code = render().match(/<script>([\s\S]*?)<\/script>/)?.[1] ?? "";
  const focus = vi.fn();
  const addEventListener = vi.fn();
  new Function("document", code)({
    addEventListener,
    getElementById: (id: string) => (id === "content" ? { focus } : null),
  });

  function click({ onSkipLink = false, metaKey = false }) {
    const event = {
      metaKey,
      target: {
        closest: (selector: string) =>
          onSkipLink && selector === 'a[href="#content"]' ? {} : null,
      },
      preventDefault: vi.fn(),
    };
    for (const [type, listener] of addEventListener.mock.calls) {
      if (type === "click") listener(event);
    }
    return event;
  }

  return { click, focus };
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

  // A #content history entry has no router state, so Next.js ignores Back to it.
  test("moves focus to the content without changing the URL", () => {
    const { click, focus } = runScript();

    const { preventDefault } = click({ onSkipLink: true });

    expect(preventDefault).toHaveBeenCalled();
    expect(focus).toHaveBeenCalled();
  });

  test.each([
    ["a click elsewhere", { onSkipLink: false }],
    ["a click that opens a new tab", { onSkipLink: true, metaKey: true }],
  ])("leaves %s to the browser", (_, options) => {
    const { click, focus } = runScript();

    const { preventDefault } = click(options);

    expect(preventDefault).not.toHaveBeenCalled();
    expect(focus).not.toHaveBeenCalled();
  });
});
