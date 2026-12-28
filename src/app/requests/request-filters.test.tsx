import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test } from "vitest";

import { RequestFilters, requestsHref } from "./request-filters";

/** Each link's href and text, and whether it is marked active. */
function links(html: string) {
  return [...html.matchAll(/<a([^>]*)>([^<]*)<\/a>/g)].map(
    ([, attrs, text]) => ({
      text,
      href: attrs.match(/href="([^"]*)"/)?.[1].replaceAll("&amp;", "&"),
      active: attrs.includes('aria-current="true"'),
    }),
  );
}

describe("requestsHref", () => {
  test("builds the URL from the filters that are set", () => {
    expect(requestsHref({})).toBe("/requests");
    expect(requestsHref({ team: "design" })).toBe("/requests?team=design");
    expect(requestsHref({ team: "design", status: "in_progress" })).toBe(
      "/requests?team=design&status=in_progress",
    );
  });
});

describe("RequestFilters", () => {
  test("shows a Team row and a Status row, each starting with All", () => {
    const html = renderToStaticMarkup(<RequestFilters filter={{}} />);
    const texts = links(html).map((link) => link.text);

    expect(html).toContain("Team:");
    expect(html).toContain("Status:");
    expect(texts).toEqual([
      "All",
      "Engineering",
      "Design",
      "Operations",
      "Finance",
      "People",
      "All",
      "Open",
      "In progress",
      "Done",
    ]);
  });

  test("names each row as a group", () => {
    const html = renderToStaticMarkup(<RequestFilters filter={{}} />);

    const groups = [...html.matchAll(/<div[^>]*role="group"[^>]*>/g)].map(
      ([tag]) => tag.match(/aria-labelledby="([^"]*)"/)?.[1],
    );
    expect(groups).toHaveLength(2);
    const labels = groups.map(
      (id) => html.match(new RegExp(`<span[^>]*id="${id}"[^>]*>([^<]*)<`))?.[1],
    );
    expect(labels).toEqual(["Team:", "Status:"]);
  });

  test("marks a chosen filter as current, not as the page", () => {
    const html = renderToStaticMarkup(
      <RequestFilters filter={{ team: "design", status: "done" }} />,
    );

    expect(html).toContain('aria-current="true"');
    expect(html).not.toContain('aria-current="page"');
  });

  test("marks both All links active when nothing is filtered", () => {
    const html = renderToStaticMarkup(<RequestFilters filter={{}} />);

    const active = links(html).filter((link) => link.active);
    expect(active.map((link) => link.text)).toEqual(["All", "All"]);
  });

  test("marks the active filters and keeps the other filter in each link", () => {
    const html = renderToStaticMarkup(
      <RequestFilters filter={{ team: "design", status: "done" }} />,
    );
    const all = links(html);
    const byText = (text: string) => all.filter((link) => link.text === text);

    expect(all.filter((link) => link.active).map((link) => link.text)).toEqual([
      "Design",
      "Done",
    ]);
    // Team links keep status=done; status links keep team=design.
    expect(byText("Finance")[0].href).toBe(
      "/requests?team=finance&status=done",
    );
    expect(byText("Open")[0].href).toBe("/requests?team=design&status=open");
    // Each All link drops only its own filter.
    const [teamAll, statusAll] = byText("All");
    expect(teamAll.href).toBe("/requests?status=done");
    expect(statusAll.href).toBe("/requests?team=design");
  });
});
