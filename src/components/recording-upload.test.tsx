import { renderToStaticMarkup } from "react-dom/server";
import { expect, test, vi } from "vitest";

import { RecordingUpload } from "./recording-upload";

test("hides a video input behind a button that doesn't submit", () => {
  const html = renderToStaticMarkup(<RecordingUpload attach={vi.fn()} />);

  expect(html).toMatch(/<input[^>]*type="file"[^>]*name="recording"/);
  expect(html).toContain('accept="video/*"');
  expect(html).toMatch(
    /<button[^>]*type="button"[^>]*>Attach a recording<\/button>/,
  );
});
