import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test } from "vitest";

import type { WorkRequest } from "@/lib/request-model";

import { RequestDetail } from "./request-detail";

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

  test("leaves a status section for the status controls", () => {
    const html = renderToStaticMarkup(<RequestDetail request={request} />);

    const section = html.match(
      /<section aria-label="Status"[^>]*>[\s\S]*?<\/section>/,
    )?.[0];
    expect(section).toContain("In progress");
  });
});
