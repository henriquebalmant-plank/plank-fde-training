import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test, vi } from "vitest";

import type { WorkRequest } from "@/lib/request-model";

import { RequestDetail } from "./request-detail";

// The status buttons only bind the action; nothing here runs it.
vi.mock("./actions", () => ({ setStatus: vi.fn() }));

const request: WorkRequest = {
  id: "6f1c1a52-4c1e-4f7e-9d4a-2b8e1c3d5f60",
  title: "Laptop for new hire",
  details: "A MacBook for the designer.\nThey start Monday.",
  team: "operations",
  priority: "urgent",
  status: "in_progress",
  createdAt: "2026-12-07T15:30:00.000Z",
};

describe("RequestDetail", () => {
  test("shows the title, badges, details and created date", () => {
    const html = renderToStaticMarkup(<RequestDetail request={request} />);

    expect(html).toContain("<h1");
    expect(html).toContain("Laptop for new hire");
    expect(html).toContain("Operations");
    expect(html).toContain("Urgent");
    expect(html).toContain("In progress");
    expect(html).toContain("A MacBook for the designer.\nThey start Monday.");
    expect(html).toContain("whitespace-pre-wrap");
    expect(html).toContain('dateTime="2026-12-07T15:30:00.000Z"');
    expect(html).toContain("Dec 7, 2026");
  });

  test("shows the status with a button for each other status", () => {
    const html = renderToStaticMarkup(<RequestDetail request={request} />);

    const section = html.match(
      /<section aria-label="Status"[^>]*>[\s\S]*?<\/section>/,
    )?.[0];
    expect(section).toMatch(
      /In progress[\s\S]*Mark as Open[\s\S]*Mark as Done/,
    );
    expect(section).not.toContain("Mark as In progress");
  });
});
