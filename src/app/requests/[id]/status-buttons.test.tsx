import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test, vi } from "vitest";

import { StatusButtons } from "./status-buttons";

// The buttons only bind the action; nothing here runs it.
vi.mock("./actions", () => ({ setStatus: vi.fn() }));

function buttonLabels(html: string): string[] {
  return [...html.matchAll(/<button[^>]*>(.*?)<\/button>/g)].map(
    (match) => match[1],
  );
}

describe("StatusButtons", () => {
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
