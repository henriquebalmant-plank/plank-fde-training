import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, test, vi } from "vitest";

import { InvestigateButton } from "./investigate-button";

// Static rendering never submits a form, so the test sets the status itself.
const { useFormStatus } = vi.hoisted(() => ({ useFormStatus: vi.fn() }));
vi.mock("react-dom", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react-dom")>()),
  useFormStatus,
}));

beforeEach(() => {
  useFormStatus.mockReset();
});

describe("InvestigateButton", () => {
  test("submits its form when nothing is running", () => {
    useFormStatus.mockReturnValue({ pending: false });

    const html = renderToStaticMarkup(<InvestigateButton />);

    expect(html).toContain('type="submit"');
    expect(html).toContain("Investigate</button>");
    expect(html).not.toContain('disabled=""');
    expect(html).not.toContain("<svg");
  });

  test("is disabled with a spinner while the action runs", () => {
    useFormStatus.mockReturnValue({ pending: true });

    const html = renderToStaticMarkup(<InvestigateButton />);

    expect(html).toContain('disabled=""');
    expect(html).toContain("<svg");
    expect(html).toContain("Investigating…");
  });
});
