import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, test, vi } from "vitest";

import { refreshForAWhile, RunRemindersView } from "./run-reminders";

// The real actions are server code, and there is no router outside Next.js.
vi.mock("./actions", () => ({ runReminders: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

afterEach(() => {
  vi.useRealTimers();
});

// PendingButton may have a status of its own, so this finds ours by its id.
const status = (html: string) =>
  /<p id="reminders-status" role="status"[^>]*>(.*?)<\/p>/.exec(html)?.[1];

describe("RunRemindersView", () => {
  test("says the reminders are running once they have started", () => {
    const html = renderToStaticMarkup(
      <RunRemindersView action={vi.fn()} started />,
    );

    expect(status(html)).toBe(
      "The reminders are running. New messages will appear below if any are due.",
    );
  });

  test("says nothing before anyone runs them", () => {
    const html = renderToStaticMarkup(<RunRemindersView action={vi.fn()} />);

    expect(status(html)).toBe("");
    expect(html).toContain("Run the reminders now</button>");
  });
});

describe("refreshForAWhile", () => {
  test("stops refreshing after 15 seconds", () => {
    vi.useFakeTimers();
    const run = vi.fn();
    const page = Object.assign(new EventTarget(), { hidden: false });

    refreshForAWhile(page as unknown as Document, run);
    vi.advanceTimersByTime(15_000);
    expect(run).toHaveBeenCalledTimes(7);

    // Coming back to the tab must not start it again.
    page.dispatchEvent(new Event("visibilitychange"));
    vi.advanceTimersByTime(60_000);
    expect(run).toHaveBeenCalledTimes(7);
  });
});
