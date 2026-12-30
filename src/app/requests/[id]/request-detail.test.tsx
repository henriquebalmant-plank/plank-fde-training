import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test, vi } from "vitest";

import type { WorkRequest } from "@/lib/request-model";

import { RequestDetail } from "./request-detail";

// The buttons only bind the actions; nothing here runs them.
vi.mock("./actions", () => ({
  setStatus: vi.fn(),
  investigateRequest: vi.fn(),
  attachRecording: vi.fn(),
  askAboutRecording: vi.fn(),
}));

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
    const html = renderToStaticMarkup(
      <RequestDetail request={request} canAct />,
    );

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
    const html = renderToStaticMarkup(
      <RequestDetail request={request} canAct />,
    );

    const section = html.match(
      /<section aria-label="Status"[^>]*>[\s\S]*?<\/section>/,
    )?.[0];
    expect(section).toMatch(
      /In progress[\s\S]*Mark as Open[\s\S]*Mark as Done/,
    );
    expect(section).not.toContain("Mark as In progress");
  });

  test("offers a viewer nothing to press", () => {
    const html = renderToStaticMarkup(
      <RequestDetail request={request} canAttach />,
    );

    expect(html).toContain("In progress");
    expect(html).toContain("No report yet.");
    expect(html).not.toMatch(/<(button|form|input)/);
  });

  test("offers to investigate when there is no report", () => {
    const html = renderToStaticMarkup(
      <RequestDetail request={request} canAct />,
    );

    const section = researchSection(html);
    expect(section).toContain("No report yet.");
    expect(section).toContain("Investigate</button>");
  });

  test("shows the report as Markdown with its date, findings and cost", () => {
    const html = renderToStaticMarkup(
      <RequestDetail
        request={request}
        canAct
        report={{
          id: "1",
          requestId: request.id,
          report: "**Yes**, up to $2,000 (policies/equipment#Laptops).",
          findings: [
            { fact: "Up to $2,000", source: "policies/equipment#Laptops" },
          ],
          dollars: 0.0425,
          createdAt: new Date("2026-12-22T15:00:00.000Z"),
        }}
      />,
    );

    const section = researchSection(html);
    expect(section).toContain("Dec 22, 2026");
    expect(section).toContain("1 finding · $0.0425");
    expect(section).toContain("<strong>Yes</strong>");
    expect(section).toContain("policies/equipment#Laptops");
    expect(section).toContain("Investigate</button>");
  });

  const document = {
    id: "1",
    requestId: request.id,
    type: "invoice" as const,
    name: "invoice-1.pdf",
    data: {
      vendor: "Acme Supplies Co.",
      vendorEmail: null,
      vendorPhone: null,
      number: "INV-4471",
      date: "2026-12-01",
      dueDate: "2026-12-31",
      currency: "USD",
      lines: [],
      subtotal: null,
      tax: null,
      total: 1551.35,
      terms: null,
    },
    confidence: { dueDate: 0.5, terms: 0.4 },
    review: ["dueDate", "terms"],
    createdAt: new Date("2026-12-22T15:00:00.000Z"),
  };

  test("shows a document's kind, date, fields and what to check", () => {
    const html = renderToStaticMarkup(
      <RequestDetail request={request} documents={[document]} />,
    );

    const section = html.match(
      /<section aria-label="Documents"[^>]*>[\s\S]*?<\/section>/,
    )?.[0];
    expect(section).toContain("invoice-1.pdf");
    expect(section).toContain("Invoice · Read");
    expect(section).toContain("Dec 22, 2026");
    expect(section).toContain("2 fields to check");
    expect(section).toContain("Acme Supplies Co.");
    expect(section?.match(/>Check</g)).toHaveLength(2);
  });

  test("counts one field, and says nothing when there is none to check", () => {
    const one = renderToStaticMarkup(
      <RequestDetail
        request={request}
        canAct
        documents={[{ ...document, review: ["terms"] }]}
      />,
    );
    expect(one).toContain("1 field to check");
    const none = renderToStaticMarkup(
      <RequestDetail
        request={request}
        canAct
        documents={[{ ...document, review: [] }]}
      />,
    );
    expect(none).not.toContain("to check");
  });

  test("leaves the section out of a request without documents", () => {
    const html = renderToStaticMarkup(
      <RequestDetail request={request} canAct />,
    );
    expect(html).not.toContain("Documents");
  });

  const recording = {
    id: "1",
    requestId: request.id,
    name: "station-4-printer.mp4",
    seconds: 42.3,
    scenes: [{ at: 0, text: "A printer" }],
    summary: "0:00-0:12: A label printer.\n0:12-0:42: Blank labels.",
    createdAt: new Date("2026-12-22T15:00:00.000Z"),
  };

  test("shows each recording's length, date, timeline and question box", () => {
    const html = renderToStaticMarkup(
      <RequestDetail request={request} canAct recordings={[recording]} />,
    );

    const section = recordingsSection(html);
    expect(section).toContain("station-4-printer.mp4");
    expect(section).toContain("0:42 · Read");
    expect(section).toContain("Dec 22, 2026");
    expect(section).toMatch(
      /0:00–0:12[\s\S]*A label printer\.[\s\S]*0:12–0:42[\s\S]*Blank labels\./,
    );
    expect(section).toContain("Ask about this recording");
    expect(section).not.toContain("Attach a recording");
  });

  test("offers the upload only when the server can read one", () => {
    const html = renderToStaticMarkup(
      <RequestDetail request={request} canAct canAttach />,
    );

    const section = recordingsSection(html);
    expect(section).toContain("No recordings yet.");
    expect(section).toContain("Attach a recording</button>");
    expect(section).toContain('accept="video/*"');
  });
});

function recordingsSection(html: string): string | undefined {
  return html.match(
    /<section aria-label="Recordings"[^>]*>[\s\S]*?<\/section>/,
  )?.[0];
}

function researchSection(html: string): string | undefined {
  return html.match(
    /<section aria-label="Research"[^>]*>[\s\S]*?<\/section>/,
  )?.[0];
}
