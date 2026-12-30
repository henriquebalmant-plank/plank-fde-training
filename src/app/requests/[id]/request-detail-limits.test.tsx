import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test, vi } from "vitest";

import type { WorkRequest } from "@/lib/request-model";

import { RequestDetail } from "./request-detail";

const upload = vi.hoisted(() =>
  vi.fn<(props: { maxBytes?: number }) => null>(),
);

vi.mock("@/components/file-upload", () => ({ FileUpload: upload }));

// The buttons only bind the actions; nothing here runs them.
vi.mock("./actions", () => ({
  setStatus: vi.fn(),
  investigateRequest: vi.fn(),
  attachRecording: vi.fn(),
  askAboutRecording: vi.fn(),
}));

const request: WorkRequest = {
  id: "6f1c1a52-4c1e-4f7e-9d4a-2b8e1c3d5f60",
  title: "Broken link https://example.com/a-very-long-path-with-no-spaces",
  details: "See https://example.com/another-very-long-path-with-no-spaces",
  team: "operations",
  priority: "urgent",
  status: "open",
  createdAt: "2026-12-07T15:30:00.000Z",
};

describe("RequestDetail limits", () => {
  test("limits a recording to what the server accepts", () => {
    renderToStaticMarkup(<RequestDetail request={request} canAct canAttach />);

    const maxBytes = upload.mock.calls[0]?.[0].maxBytes;
    expect(maxBytes).toBeGreaterThan(0);
    // The server's 50 MB covers the whole form, not only the file.
    expect(maxBytes).toBeLessThan(50 * 1024 * 1024);
  });

  test("wraps a long word in the title and the details", () => {
    const html = renderToStaticMarkup(<RequestDetail request={request} />);

    const title = html.match(/<h1[^>]*>/)?.[0];
    const details = html.match(
      new RegExp(`<p[^>]*>(?=${request.details})`),
    )?.[0];
    expect(title).toMatch(/class="[^"]*\bwrap-anywhere\b/);
    expect(details).toMatch(/class="[^"]*\bwrap-anywhere\b/);
  });
});
