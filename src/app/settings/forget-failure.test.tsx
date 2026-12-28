import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, expect, test, vi } from "vitest";

import type { Memory } from "@/lib/memory";

import { ConfirmForgetAll } from "./forget-all";
import { MemoryRow } from "./memory-row";

vi.mock("./actions", () => ({
  forgetMemory: vi.fn(),
  forgetEverything: vi.fn(),
}));

// Static rendering never submits a form, so the test sets the state itself.
const { useActionState } = vi.hoisted(() => ({ useActionState: vi.fn() }));
vi.mock("react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react")>()),
  useActionState,
}));

beforeEach(() => {
  useActionState.mockReset();
});

const memory: Memory = {
  id: "1",
  kind: "case",
  text: "Is changing courier.",
  createdAt: "2026-12-21T23:30:00.000Z",
};

test("says when a fact wasn't forgotten, with a retry", () => {
  useActionState.mockReturnValue([{ failed: true }, vi.fn(), false]);

  const html = renderToStaticMarkup(<MemoryRow memory={memory} />);

  expect(html).toContain('role="alert"');
  expect(html).toContain("forget this. Nothing changed.");
  expect(html).toContain('aria-label="Try again:');
});

test("hides the failure and disables the button while it retries", () => {
  useActionState.mockReturnValue([{ failed: true }, vi.fn(), true]);

  const html = renderToStaticMarkup(<MemoryRow memory={memory} />);

  expect(html).not.toContain('role="alert"');
  expect(html).toContain("Forgetting…");
  expect(html).toContain('disabled=""');
});

test("says when forgetting everything failed", () => {
  useActionState.mockReturnValue([{ failed: true }, vi.fn(), false]);

  const html = renderToStaticMarkup(
    <ConfirmForgetAll count={2} onCancel={() => {}} />,
  );

  expect(html).toContain('role="alert"');
  expect(html).toContain("forget them. Nothing changed.");
  expect(html).toContain("Try again");
});
