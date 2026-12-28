import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, test, vi } from "vitest";

import { StatusButtons } from "./status-buttons";

// The buttons only bind the action; nothing here runs it.
vi.mock("./actions", () => ({ setStatus: vi.fn() }));

// Static rendering never submits a form, so the test sets the status itself.
const { useFormStatus } = vi.hoisted(() => ({ useFormStatus: vi.fn() }));
vi.mock("react-dom", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react-dom")>()),
  useFormStatus,
}));

beforeEach(() => {
  useFormStatus.mockReset();
  useFormStatus.mockReturnValue({ pending: false });
});

function buttonLabels(html: string): string[] {
  return [...html.matchAll(/<button[^>]*>(.*?)<\/button>/g)].map(
    (match) => match[1],
  );
}

describe("StatusButtons", () => {
  test("disables the buttons and says it is saving while a change runs", () => {
    useFormStatus.mockReturnValue({ pending: true });

    const html = renderToStaticMarkup(
      <StatusButtons
        requestId="6f1c1a52-4c1e-4f7e-9d4a-2b8e1c3d5f60"
        current="open"
      />,
    );

    expect(html).toContain("Saving…");
    expect(html).toContain('disabled=""');
  });

  test("gives each status its own form", () => {
    const html = renderToStaticMarkup(
      <StatusButtons
        requestId="6f1c1a52-4c1e-4f7e-9d4a-2b8e1c3d5f60"
        current="open"
      />,
    );

    expect(html.match(/<form/g)).toHaveLength(2);
  });

  test("offers every status except the current one", () => {
    const html = renderToStaticMarkup(
      <StatusButtons
        requestId="6f1c1a52-4c1e-4f7e-9d4a-2b8e1c3d5f60"
        current="open"
      />,
    );

    expect(buttonLabels(html)).toEqual(["Mark as In progress", "Mark as Done"]);
  });

  test("offers Open again once the request is done", () => {
    const html = renderToStaticMarkup(
      <StatusButtons
        requestId="6f1c1a52-4c1e-4f7e-9d4a-2b8e1c3d5f60"
        current="done"
      />,
    );

    expect(buttonLabels(html)).toEqual(["Mark as Open", "Mark as In progress"]);
  });
});
