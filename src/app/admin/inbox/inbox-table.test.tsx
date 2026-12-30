import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test, vi } from "vitest";

import type { InboxItem } from "@/lib/inbox-model";

import { InboxTable } from "./inbox-table";

vi.mock("./actions", () => ({ review: vi.fn() }));

const REQUEST = "00000000-0000-4000-8000-000000000001";

function render(changes: Partial<InboxItem>, canReview = true): string {
  const item: InboxItem = {
    id: "00000000-0000-4000-8000-000000000002",
    name: "harbor-supplies-0412.pdf",
    mediaType: "application/pdf",
    status: "received",
    kind: null,
    record: null,
    confidence: null,
    review: [],
    requestId: null,
    requestTitle: null,
    error: null,
    createdAt: new Date("2026-12-23T10:42:00Z"),
    updatedAt: new Date("2026-12-23T10:42:00Z"),
    ...changes,
  };
  return renderToStaticMarkup(
    <InboxTable items={[item]} canReview={canReview} />,
  );
}

describe("InboxTable", () => {
  test("says when there are no documents", () => {
    const html = renderToStaticMarkup(<InboxTable items={[]} canReview />);

    expect(html).toContain("No documents yet.");
    expect(html).not.toContain("<table");
  });

  test("shows a new document with its time and nothing to decide", () => {
    const html = render({});

    expect(html).toContain("harbor-supplies-0412.pdf");
    expect(html).toContain("Dec 23, 10:42 UTC");
    expect(html).toContain("Received");
    expect(html).not.toContain("<button");
    expect(html).not.toContain("<a ");
  });

  test("asks for a decision and names the fields to check", () => {
    const html = render({
      status: "awaiting_review",
      kind: "invoice",
      review: ["dueDate", "tax"],
    });

    expect(html).toContain("Needs review");
    expect(html).toContain("Invoice");
    expect(html).toContain("Due date, tax");
    expect(html).toContain('aria-label="Approve harbor-supplies-0412.pdf"');
    expect(html).toContain('aria-label="Reject harbor-supplies-0412.pdf"');
  });

  test("offers a viewer no decision", () => {
    const html = render({ status: "awaiting_review", kind: "invoice" }, false);

    expect(html).toContain("Waiting for an agent.");
    expect(html).not.toContain("<button");
  });

  test("links a filed document to its request, with nothing left to check", () => {
    const html = render({
      status: "stored",
      kind: "invoice",
      review: ["tax"],
      requestId: REQUEST,
      requestTitle: "Pay Harbor Supplies",
    });

    expect(html).toContain("Filed");
    expect(html).toContain(`href="/requests/${REQUEST}"`);
    expect(html).toContain("Pay Harbor Supplies");
    expect(html).not.toContain("Tax");
    expect(html).not.toContain("<button");
  });

  test("says why an expired document was not filed", () => {
    const html = render({ status: "expired" });

    expect(html).toContain("Nobody reviewed it in time. Nothing was filed.");
    expect(html).not.toContain("<button");
  });

  test("says a rejected document was not filed", () => {
    const html = render({ status: "rejected" });

    expect(html).toContain("Nothing was filed.");
    expect(html).not.toContain("Nobody reviewed it");
    expect(html).not.toContain("<button");
  });

  test("leaves nothing to check once a document is closed", () => {
    for (const status of ["rejected", "expired"] as const) {
      const html = render({ status, review: ["tax"] });

      expect(html).not.toContain("Tax");
    }
  });

  test("has a caption for screen readers", () => {
    const html = render({});

    expect(html).toMatch(/<caption[^>]*class="[^"]*\bsr-only\b/);
  });

  test("says why a document failed", () => {
    const html = render({
      status: "failed",
      error: "The document has no text to read",
    });

    expect(html).toContain("Failed");
    expect(html).toContain("The document has no text to read");
  });
});
