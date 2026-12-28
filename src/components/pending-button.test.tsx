import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, test, vi } from "vitest";

import { PendingButton } from "./pending-button";

// Static rendering never submits a form, so the test sets the status itself.
const { useFormStatus } = vi.hoisted(() => ({ useFormStatus: vi.fn() }));
vi.mock("react-dom", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react-dom")>()),
  useFormStatus,
}));

beforeEach(() => {
  useFormStatus.mockReset();
});

// What the element with role="status" holds, or undefined without one.
const status = (html: string) =>
  /<span role="status"[^>]*>(.*?)<\/span>/.exec(html)?.[1];

describe("PendingButton", () => {
  test("submits its form when nothing is running", () => {
    useFormStatus.mockReturnValue({ pending: false });

    const html = renderToStaticMarkup(
      <PendingButton busy="Investigating…">Investigate</PendingButton>,
    );

    expect(html).toContain('type="submit"');
    expect(html).toContain("Investigate</button>");
    expect(html).not.toContain('disabled=""');
    expect(html).not.toContain("<svg");
  });

  test("is disabled with a spinner while the action runs", () => {
    useFormStatus.mockReturnValue({ pending: true });

    const html = renderToStaticMarkup(
      <PendingButton busy="Investigating…">Investigate</PendingButton>,
    );

    expect(html).toContain('disabled=""');
    expect(html).toContain("<svg");
    expect(html).toContain("Investigating…");
  });

  test("announces the busy text while the action runs", () => {
    useFormStatus.mockReturnValue({ pending: true });

    const html = renderToStaticMarkup(
      <PendingButton busy="Investigating…">Investigate</PendingButton>,
    );

    expect(status(html)).toBe("Investigating…");
  });

  test("keeps an empty status when nothing runs", () => {
    useFormStatus.mockReturnValue({ pending: false });

    const html = renderToStaticMarkup(
      <PendingButton busy="Investigating…">Investigate</PendingButton>,
    );

    expect(status(html)).toBe("");
  });

  test("announces it when the button has its own label", () => {
    useFormStatus.mockReturnValue({ pending: true });

    const html = renderToStaticMarkup(
      <PendingButton busy="Approving…" aria-label="Approve a.pdf">
        Approve
      </PendingButton>,
    );

    expect(status(html)).toBe("Approving…");
    // Inside the button, its aria-label would hide the status.
    expect(html).toContain('</button><span role="status"');
  });
});
