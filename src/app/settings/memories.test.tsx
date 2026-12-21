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
