import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { pollWhileVisible } from "./poll";

class Page extends EventTarget {
  hidden = false;
  show(visible: boolean) {
    this.hidden = !visible;
    this.dispatchEvent(new Event("visibilitychange"));
  }
}

// The functions only use what Page has.
const asDocument = (page: Page) => page as unknown as Document;

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

test("runs on every tick until it is stopped", () => {
  const run = vi.fn();
  const page = new Page();
  const stop = pollWhileVisible(asDocument(page), run, 2_000);

  vi.advanceTimersByTime(6_000);
  expect(run).toHaveBeenCalledTimes(3);

  stop();
  page.show(true);
  vi.advanceTimersByTime(6_000);
  expect(run).toHaveBeenCalledTimes(3);
});

test("stops while the tab is hidden and catches up when it is back", () => {
  const run = vi.fn();
  const page = new Page();
  pollWhileVisible(asDocument(page), run, 2_000);

  page.show(false);
  vi.advanceTimersByTime(10_000);
  expect(run).not.toHaveBeenCalled();

  page.show(true);
  expect(run).toHaveBeenCalledTimes(1);
  vi.advanceTimersByTime(4_000);
  expect(run).toHaveBeenCalledTimes(3);
});

test("waits for a tab that was opened in the background", () => {
  const run = vi.fn();
  const page = new Page();
  page.hidden = true;
  pollWhileVisible(asDocument(page), run, 2_000);

  vi.advanceTimersByTime(4_000);

  expect(run).not.toHaveBeenCalled();
});
