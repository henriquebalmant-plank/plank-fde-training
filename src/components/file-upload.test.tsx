import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test, vi } from "vitest";

import { FileUpload, refusal } from "./file-upload";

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
  expect(html).not.toContain("multiple");
});

test("lets the picker take several files with multiple", () => {
  const html = renderToStaticMarkup(
    <FileUpload
      action={vi.fn()}
      name="documents"
      accept=".pdf"
      label="Upload documents"
      busy="Uploading…"
      multiple
      maxFiles={10}
    />,
  );

  expect(html).toMatch(/<input[^>]*multiple=""/);
});

describe("refusal", () => {
  const files = (...megabytes: number[]) =>
    megabytes.map((size) => ({ size: size * MEGABYTE }));
  const limits = { maxBytes: 4 * MEGABYTE, maxFiles: 10 };

  test("refuses a file whose type isn't accepted", () => {
    const docx = {
      name: "notes.docx",
      type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      size: 1,
    };

    expect(refusal([docx], { accept: ".pdf,image/png" })).toContain(
      "notes.docx",
    );
  });

  test("refuses an empty file", () => {
    const empty = { name: "a.pdf", type: "application/pdf", size: 0 };

    expect(refusal([empty], { accept: ".pdf" })).toContain("empty");
  });

  test("accepts a match by extension, exact type or wildcard", () => {
    const accepted = (name: string, type: string, accept: string) =>
      refusal([{ name, type, size: 1 }], { accept });

    expect(accepted("a.PDF", "application/pdf", ".pdf")).toBeUndefined();
    expect(accepted("a", "image/png", "image/png")).toBeUndefined();
    expect(accepted("a", "video/mp4", "video/*")).toBeUndefined();
  });

  test("still accepts files given by size alone", () => {
    expect(refusal([{ size: 1 }], {})).toBeUndefined();
  });

  test("names the file's size and the limit", () => {
    expect(refusal(files(6.2), { maxBytes: 4 * MEGABYTE })).toBe(
      "That file is 6.2 MB. Choose one up to 4 MB.",
    );
  });

  test("never says a file over the limit is as large as the limit", () => {
    expect(
      refusal([{ size: 4 * MEGABYTE + 1 }], { maxBytes: 4 * MEGABYTE }),
    ).toBe("That file is 4.1 MB. Choose one up to 4 MB.");
  });

  test("limits the size of all the files together", () => {
    expect(refusal(files(3, 3.2), limits)).toBe(
      "Those files are 6.2 MB together. Choose up to 4 MB.",
    );
  });

  test("limits how many files there are", () => {
    expect(refusal(files(...Array(11).fill(0.1)), limits)).toBe(
      "Those are 11 files. Choose up to 10.",
    );
  });

  test("accepts files at the limits, and any file without limits", () => {
    expect(refusal(files(1, 3), limits)).toBeUndefined();
    expect(refusal(files(...Array(10).fill(0.1)), limits)).toBeUndefined();
    expect(refusal(files(500), {})).toBeUndefined();
  });
});
