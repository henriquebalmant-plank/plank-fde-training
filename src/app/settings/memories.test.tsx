import { renderToStaticMarkup } from "react-dom/server";
import { expect, test, vi } from "vitest";

import type { Memory } from "@/lib/memory";

import { ConfirmForgetAll } from "./forget-all";
import { Memories } from "./memories";

// The buttons only bind the actions; nothing here runs them.
vi.mock("./actions", () => ({
  forgetMemory: vi.fn(),
  forgetEverything: vi.fn(),
}));

const memories: Memory[] = [
  ["1", "case", "Is changing courier.", "2026-12-21T23:30:00.000Z"],
  ["2", "preference", "Likes short answers.", "2026-12-20T10:00:00.000Z"],
  ["3", "preference", "Prefers TypeScript.", "2026-12-18T10:00:00.000Z"],
].map(
  ([id, kind, text, createdAt]) => ({ id, kind, text, createdAt }) as Memory,
);

test("groups the facts by kind, each with its own Forget button", () => {
  const html = renderToStaticMarkup(<Memories memories={memories} />);

  // Kinds in a fixed order, newest first inside each, and no empty group.
  expect(
    [...html.matchAll(/<h3[^>]*>(.*?)<|<p class="wrap-anywhere">(.*?)</g)].map(
      ([, heading, text]) => heading ?? text,
    ),
  ).toEqual([
    "Preferences",
    "Likes short answers.",
    "Prefers TypeScript.",
    "Cases",
    "Is changing courier.",
  ]);
  for (const { text } of memories) {
    expect(html).toContain(`aria-label="Forget: ${text}"`);
  }
  expect(html).toContain("Dec 21, 2026");
  expect(html).toContain(">Forget all</button>");
});

test("says how to start when nothing is remembered", () => {
  const html = renderToStaticMarkup(<Memories memories={[]} />);

  expect(html).toContain("Nothing yet");
  expect(html).toContain('href="/chat"');
  expect(html).not.toContain("<button");
});

/** The text of the status element, which has to come before everything else. */
function status(shown: Memory[]) {
  const html = renderToStaticMarkup(<Memories memories={shown} />);
  return html.match(/^<p role="status" class="sr-only">(.*?)<\/p>/)?.[1];
}

test("says how many facts there are", () => {
  expect(status(memories)).toContain("3 facts");
});

test("uses the singular for one", () => {
  const text = status(memories.slice(0, 1));

  expect(text).toContain("1 fact");
  expect(text).not.toContain("1 facts");
});

test("says there are none in the same place", () => {
  expect(status([])).toBe("WorkBot remembers nothing.");
});

test.each([
  [1, "Forget 1 fact?"],
  [5, "Forget all 5 facts?"],
])("asks before forgetting %i", (count, question) => {
  const html = renderToStaticMarkup(
    <ConfirmForgetAll count={count} onCancel={() => {}} />,
  );

  expect(html).toContain(question);
  expect(html).toContain("Cancel");
});
