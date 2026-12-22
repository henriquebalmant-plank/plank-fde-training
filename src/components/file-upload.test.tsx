import { renderToStaticMarkup } from "react-dom/server";
import { expect, test, vi } from "vitest";

import { FileUpload, tooLargeMessage } from "./file-upload";

const MEGABYTE = 1024 * 1024;

test("hides a file input behind a button that doesn't submit", () => {
  const html = renderToStaticMarkup(
    <FileUpload
      action={vi.fn()}
      name="recording"
      accept="video/*"
      label="Attach a recording"
      busy="Reading the recording…"
    />,
  );

  expect(html).toMatch(/<input[^>]*type="file"[^>]*name="recording"/);
  expect(html).toContain('accept="video/*"');
  expect(html).toContain('aria-label="Attach a recording"');
  expect(html).toMatch(
    /<button[^>]*type="button"[^>]*>Attach a recording<\/button>/,
  );
  expect(html).not.toContain('role="alert"');
});

test("names the file's size and the limit", () => {
  expect(tooLargeMessage(6.2 * MEGABYTE, 4 * MEGABYTE)).toBe(
    "That file is 6.2 MB. Choose one up to 4 MB.",
  );
});

test("never says a file over the limit is as large as the limit", () => {
  expect(tooLargeMessage(4 * MEGABYTE + 1, 4 * MEGABYTE)).toBe(
    "That file is 4.1 MB. Choose one up to 4 MB.",
  );
});
