import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test } from "vitest";

import { Markdown } from "@/components/chat/markdown";

const render = (text: string) =>
  renderToStaticMarkup(<Markdown>{text}</Markdown>);

describe("Markdown", () => {
  test("shows a code block highlighted, with its language and a copy button", () => {
    const html = render("```ts\nconst rate = 0.725;\n```");

    expect(html).toContain("TypeScript");
    expect(html).toContain("Copy");
    expect(html).toContain('<span class="hljs-keyword">const</span>');
    expect(html).toContain('<span class="hljs-number">0.725</span>');
  });

  test("shows a code block without a language", () => {
    const html = render("```\nplain\n```");

    expect(html).toContain("<span>Code</span>");
    expect(html).toContain("plain");
  });

  test("shows a code block whose language is a name every object has", () => {
    expect(render("```__proto__\nplain\n```")).toContain("plain");
  });

  test("drops images and keeps raw HTML as text", () => {
    const html = render(
      'Hi ![x](https://evil.example/?q=secret) <img src="https://evil.example/">',
    );

    expect(html).not.toContain("<img");
    expect(html).not.toContain("q=secret");
  });

  test("opens links in a new tab", () => {
    expect(render("[Docs](https://example.com)")).toContain('target="_blank"');
  });
});
