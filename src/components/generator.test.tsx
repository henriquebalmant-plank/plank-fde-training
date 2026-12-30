import { applySpecPatch, type Spec } from "@json-render/core";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test, vi } from "vitest";

import {
  finishedPage,
  Generator,
  GeneratorView,
  type GeneratorViewProps,
} from "@/components/generator";
import { PAGE_END } from "@/lib/page-end";

vi.mock("@/components/generated-ui", () => ({
  GeneratedUI: ({ spec, streaming }: { spec: Spec; streaming?: boolean }) => (
    <div data-streaming={streaming}>root is {spec.root}</div>
  ),
}));

const page: Spec = {
  root: "page",
  elements: {
    page: { type: "Page", props: { title: "Operations" }, children: [] },
  },
};
/** The spec after a reply that reached its end mark. */
const ended = (spec: Spec): Spec =>
  applySpecPatch(structuredClone(spec), JSON.parse(PAGE_END));
const none: Spec = { root: "", elements: {} };

const render = (props: Partial<GeneratorViewProps>) =>
  renderToStaticMarkup(
    <GeneratorView
      assistant="WorkBot"
      teamLabels={{}}
      canFile
      spec={null}
      editing={false}
      streaming={false}
      failed={false}
      onGenerate={() => {}}
      onRetry={() => {}}
      onNewPage={() => {}}
      {...props}
    />,
  );

describe("Generator", () => {
  test("starts with a description field and three examples", () => {
    const html = renderToStaticMarkup(
      <Generator assistant="WorkBot" teamLabels={{}} canFile />,
    );

    expect(html).toContain('aria-label="Description"');
    expect(html).toContain("Create page");
    expect(html).toContain("Operations dashboard");
    expect(html).toContain("Request form");
    expect(html).toContain("Timeline of requests");
    expect(html).not.toContain("New page");
    expect(html).not.toContain("Generated page");
  });

  test("offers no request form to someone who can't file one", () => {
    const html = render({ canFile: false });

    expect(html).toContain("Operations dashboard");
    expect(html).not.toContain("Request form");
  });

  test("says it is building before the first patch, with a way out", () => {
    const html = render({ spec: none, streaming: true });

    expect(html).toContain("Building the page");
    expect(html).toContain("New page");
    expect(html).toMatch(/<button[^>]* disabled=""[^>]*>Update/);
    expect(html).not.toContain("root is");
    expect(html).not.toContain("Operations dashboard");
  });

  test("shows a page while it streams", () => {
    const html = render({ spec: page, streaming: true });

    expect(html).toContain('<div data-streaming="true">root is page</div>');
  });

  test("offers a change or a new page once a page is on screen", () => {
    const html = render({ spec: page, editing: true });

    expect(html).toContain("root is page");
    expect(html).toContain("Describe a change to this page");
    expect(html).toContain("New page");
    expect(html).not.toContain("Updating the page");
    expect(html).not.toContain("Operations dashboard");
  });

  test("says it is updating while an edit streams", () => {
    const html = render({ spec: page, editing: true, streaming: true });

    expect(html).toContain("Updating the page");
    expect(html).toContain("root is page");
  });

  test("a first page that fails offers a retry and the examples", () => {
    const html = render({ failed: true });

    expect(html).toContain('role="alert"');
    expect(html).toContain("No page came back.");
    expect(html).toContain("Try again");
    expect(html).toContain("Operations dashboard");
  });

  test("an edit that fails keeps the page on screen", () => {
    const html = render({ spec: page, editing: true, failed: true });

    expect(html).toContain("The page wasn’t updated.");
    expect(html).toContain("Try again");
    expect(html).toContain("root is page");
  });

  test("says the page is ready once it finishes", () => {
    const html = render({ spec: page, editing: true });

    expect(html).toContain("The page is ready.");
  });

  test("doesn't say ready after a failure", () => {
    const html = render({ spec: page, editing: true, failed: true });

    expect(html).not.toContain("The page is ready.");
  });

  test("keeps one status region in every state", () => {
    const views = [
      render({}),
      render({ spec: none, streaming: true }),
      render({ spec: page, editing: true }),
      render({ failed: true }),
    ];

    for (const html of views) {
      expect(html.match(/role="status"/g)).toHaveLength(1);
    }
  });
});

describe("finishedPage", () => {
  test("returns a finished page, new or edited", () => {
    const edited: Spec = {
      ...page,
      elements: { page: { ...page.elements.page, props: { title: "Ops" } } },
    };

    // Without the end mark, so an edit doesn't send it back to the model.
    expect(finishedPage(ended(page), null)).toEqual(page);
    expect(finishedPage(ended(edited), page)).toEqual(edited);
  });

  test("returns null when no root came back, or its element is missing", () => {
    expect(finishedPage(ended(none), null)).toBeNull();
    expect(
      finishedPage(ended({ root: "page", elements: {} }), null),
    ).toBeNull();
  });

  test("returns null when the reply stopped before its end mark", () => {
    expect(finishedPage(page, null)).toBeNull();
    expect(finishedPage(page, none)).toBeNull();
  });

  test("returns null when an edit changed nothing", () => {
    expect(finishedPage(ended(page), page)).toBeNull();
  });
});
