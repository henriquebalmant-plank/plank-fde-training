import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test } from "vitest";

import type { WorkRequest } from "@/lib/request-model";

import { RequestsTable } from "./requests-table";

const requests: WorkRequest[] = [
  {
    id: "6f1c1a52-4c1e-4f7e-9d4a-2b8e1c3d5f60",
    title: "Laptop for new hire",
    details: "A MacBook for the designer starting Monday.",
    team: "operations",
    priority: "urgent",
    status: "open",
    createdAt: "2026-12-07T15:30:00.000Z",
  },
  {
    id: "0a9b8c7d-6e5f-4a3b-8c2d-1e0f9a8b7c6d",
    title: "Update the brand guide",
    details: "New logo colours.",
    team: "design",
    priority: "low",
    status: "in_progress",
    createdAt: "2026-12-01T09:00:00.000Z",
  },
];

describe("RequestsTable", () => {
  test("renders a row per request with its title, team, badges and date", () => {
    const html = renderToStaticMarkup(<RequestsTable requests={requests} />);

    // One header row plus one row per request.
    expect(html.match(/<tr/g)).toHaveLength(requests.length + 1);
    expect(html).toContain("Laptop for new hire");
    expect(html).toContain("Operations");
    expect(html).toContain("Urgent");
    expect(html).toContain("Open");
    expect(html).toContain("Dec 7, 2026");
    expect(html).toContain("Update the brand guide");
    expect(html).toContain("Design");
    expect(html).toContain("Low");
    expect(html).toContain("In progress");
    expect(html).not.toContain("No requests yet.");
  });

  test("names each row by its title", () => {
    const html = renderToStaticMarkup(<RequestsTable requests={requests} />);

    const rowHeaders = html.match(/<th [^>]*scope="row"[^>]*>.*?<\/th>/g);
    expect(rowHeaders).toHaveLength(requests.length);
    requests.forEach((request, index) => {
      expect(rowHeaders?.[index]).toContain(request.title);
    });
    expect(html.match(/<th [^>]*scope="col"/g)).toHaveLength(5);
  });

  test("lets a long title wrap", () => {
    const html = renderToStaticMarkup(<RequestsTable requests={requests} />);

    const titleCell = html.match(/<th [^>]*scope="row"[^>]*>/)?.[0];
    expect(titleCell).toMatch(/class="[^"]*\bwhitespace-normal\b/);
  });

  test("has a caption for screen readers", () => {
    const html = renderToStaticMarkup(<RequestsTable requests={requests} />);

    expect(html).toMatch(/<caption [^>]*class="[^"]*\bsr-only\b/);
  });

  test("links each title to its request page", () => {
    const html = renderToStaticMarkup(<RequestsTable requests={requests} />);

    for (const request of requests) {
      expect(html).toContain(`href="/requests/${request.id}"`);
    }
  });

  test("shows the empty state, linking to the intake form, when given no requests", () => {
    const html = renderToStaticMarkup(<RequestsTable requests={[]} canFile />);

    expect(html).toContain("No requests yet.");
    expect(html).toContain('href="/requests/new"');
    expect(html).not.toContain("<table");
    // A viewer can't file one.
    expect(renderToStaticMarkup(<RequestsTable requests={[]} />)).not.toContain(
      'href="/requests/new"',
    );
  });

  test("says no requests match, linking to the unfiltered list, when filtered to nothing", () => {
    const html = renderToStaticMarkup(<RequestsTable requests={[]} filtered />);

    expect(html).toContain("No requests match these filters.");
    expect(html).toContain('href="/requests"');
    expect(html).not.toContain("No requests yet.");
    expect(html).not.toContain("<table");
  });
});
