// Prints two sample documents with the Chrome installed on this machine, then
// calls the real Anthropic API with claude-haiku-5-5: a few cents at most.
import { join } from "node:path";
import { pathToFileURL } from "node:url";

import { createAnthropic } from "@ai-sdk/anthropic";
import { chromium, type Browser, type Page } from "playwright-core";
import { afterAll, beforeAll, expect, test } from "vitest";

import { schemas } from "./document-model";
import { classify } from "./documents";
import { extract, fromPath, type Source } from "./extract";

const sample = (name: string) => join("content/eval/documents", name);

function haiku() {
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) {
    throw new Error(
      "Add ANTHROPIC_API_KEY to .env.local to run pnpm test:live",
    );
  }
  return createAnthropic({ apiKey })("claude-haiku-5-5");
}

let chrome: Browser;
beforeAll(async () => {
  chrome = await chromium.launch({ channel: "chrome" });
});
afterAll(() => chrome?.close());

/** What `print` makes of a sample page open in Chrome. */
async function printed(
  name: string,
  print: (page: Page) => Promise<Uint8Array>,
): Promise<Uint8Array> {
  const page = await chrome.newPage();
  try {
    await page.goto(pathToFileURL(sample(name)).href);
    return await print(page);
  } finally {
    await page.close();
  }
}

test("reads an invoice from a PDF", async () => {
  const source: Source = {
    kind: "file",
    data: await printed("invoice-1.html", (page) => page.pdf()),
    mediaType: "application/pdf",
  };
  const model = haiku();
  expect(await classify(source, model)).toBe("invoice");
  const result = await extract(source, schemas.invoice, model);
  console.log("invoice PDF:", result);
  expect(result.data).toMatchObject({
    vendor: "Acme Supplies Co.",
    number: "INV-4471",
    dueDate: "2026-12-31",
    total: 1551.35,
  });
});

test("reads a form from an image", async () => {
  const source: Source = {
    kind: "file",
    data: await printed("letter-3.html", (page) =>
      page.screenshot({ fullPage: true }),
    ),
    mediaType: "image/png",
  };
  const model = haiku();
  expect(await classify(source, model)).toBe("letter");
  const result = await extract(source, schemas.letter, model);
  console.log("form image:", result);
  const visitor = result.data.fields.find(({ name }) => /visitor/i.test(name));
  expect(visitor?.value).toBe("Marisol Quintero");
});

test("reads a complaint from an email", async () => {
  const source = await fromPath(sample("email-1.txt"));
  const model = haiku();
  expect(await classify(source, model)).toBe("email");
  const result = await extract(source, schemas.email, model);
  console.log("email:", result);
  expect(result.data).toMatchObject({ intent: "complaint", urgency: "high" });
});
