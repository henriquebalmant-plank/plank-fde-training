import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test, vi } from "vitest";

import type { PromptVersion } from "@/lib/prompts";

import { PromptVersions } from "./prompt-versions";

vi.mock("./actions", () => ({ saveSplit: vi.fn(), createVersion: vi.fn() }));

const versions: PromptVersion[] = [
  {
    name: "workbot/system",
    version: 2,
    text: "The second text.",
    note: "Adds a rule.",
    share: 30,
    createdAt: new Date("2026-12-23T10:05:00Z"),
  },
  {
    name: "workbot/system",
    version: 1,
    text: "The first text.",
    note: "The first version.",
    share: 70,
    createdAt: new Date("2026-12-23T09:40:00Z"),
  },
];

const render = (readOnly: boolean) =>
  renderToStaticMarkup(
    <PromptVersions versions={versions} readOnly={readOnly} />,
  );

describe("PromptVersions", () => {
  test("shows each version's note, date, share and text", () => {
    const html = render(false);

    expect(html).toContain("Adds a rule.");
    expect(html).toContain("Dec 23, 10:05 UTC");
    expect(html).toMatch(/<input[^>]*name="share-2"[^>]*value="30"/);
    expect(html).toMatch(/<input[^>]*name="share-1"[^>]*value="70"/);
    expect(html).toContain("The first text.");
  });

  test("starts a new version from the newest text", () => {
    expect(render(false)).toMatch(/<textarea[^>]*>The second text\.</);
  });

  test("has no form on production, and says why", () => {
    const html = render(true);

    expect(html).toContain(
      "Read-only on production until WorkBot has sign-in.",
    );
    expect(html).toContain("30%");
    expect(html).toContain("Read version 1");
    expect(html).not.toMatch(/<(form|input|textarea|button)/);
  });
});
