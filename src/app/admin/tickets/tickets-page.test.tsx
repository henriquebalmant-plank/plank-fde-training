import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test, vi } from "vitest";

import type { StoredTicket } from "@/lib/tickets";

import TicketsPage from "./page";
import { SyncPanelView } from "./sync-panel";
import { formatAge, formatChanged } from "./ticket-format";
import { TicketsTable } from "./tickets-table";

// The real action is server code.
vi.mock("./actions", () => ({ syncNow: vi.fn() }));
vi.mock("@/lib/config", () => ({
  config: { databaseUrl: "memory://", github: {} },
}));

const ticket: StoredTicket = {
  id: "github#7",
  source: "github",
  key: "7",
  title: "Light out in bay 4",
  body: "It flickers.",
  state: "open",
  assignee: "sam",
  team: null,
  labels: ["facilities", "urgent"],
  link: "https://github.com/acme/desk/issues/7",
  updatedAt: "2026-12-28T18:36:15.000Z",
  applied: [],
};

test("without configuration, the page names the variables and has no button", () => {
  const html = renderToStaticMarkup(<TicketsPage />);

  expect(html).toContain("Not configured. Set GITHUB_TOKEN and GITHUB_REPO");
  expect(html).not.toContain("<button");
});

describe("TicketsTable", () => {
  test("shows a ticket's title, link, labels, state, assignee and time", () => {
    const html = renderToStaticMarkup(
      <TicketsTable tickets={[ticket]} pulled />,
    );

    expect(html).toContain('href="https://github.com/acme/desk/issues/7"');
    expect(html).toContain("Light out in bay 4</a>");
    expect(html).toContain("#7 · facilities · urgent");
    expect(html).toContain("Open</span>");
    expect(html).toContain("sam</td>");
    expect(html).toContain("28 Dec, 18:36 UTC");
  });

  test("shows a closed ticket that nobody has", () => {
    const html = renderToStaticMarkup(
      <TicketsTable
        tickets={[{ ...ticket, state: "closed", assignee: null }]}
        pulled
      />,
    );

    expect(html).toContain("Closed</span>");
    expect(html).toContain("Nobody</td>");
  });

  test("tells a copy never pulled from a repository without issues", () => {
    const note = (pulled: boolean) =>
      renderToStaticMarkup(<TicketsTable tickets={[]} pulled={pulled} />);

    expect(note(false)).toContain(
      "No tickets yet. Press Sync now to pull them.",
    );
    expect(note(true)).toContain("This repository has no issues.");
  });
});

describe("SyncPanelView", () => {
  const view = (props: Partial<Parameters<typeof SyncPanelView>[0]>) =>
    renderToStaticMarkup(
      <SyncPanelView total={55} state="idle" action={vi.fn()} {...props}>
        <h1>Tickets</h1>
      </SyncPanelView>,
    );

  test("shows the copy's age and size", () => {
    const html = view({ age: "4 minutes ago" });

    expect(html).toContain("Last pulled 4 minutes ago. 55 tickets.");
    expect(html).not.toContain('role="alert"');
  });

  test("after a failed pull, says how old the copy is", () => {
    const html = view({ age: "3 hours ago", state: "failed" });

    expect(html).toMatch(
      /role="alert"[^>]*>The pull failed\. This copy is from 3 hours ago\.</,
    );
    expect(html).not.toContain("Last pulled");
  });

  test("after a first pull that failed, claims no age", () => {
    expect(view({ state: "failed" })).toContain(
      "The pull failed. No pull has finished yet.",
    );
  });
});

test.each([
  [59, "less than a minute ago"],
  [60, "1 minute ago"],
  [59 * 60, "59 minutes ago"],
  [60 * 60, "1 hour ago"],
  [3 * 24 * 3600, "3 days ago"],
])("%i seconds is %s", (seconds, text) => {
  const now = new Date("2026-12-30T12:00:00Z");
  expect(formatAge(new Date(now.getTime() - seconds * 1000), now)).toBe(text);
});

test("a change shows its day and time in UTC", () => {
  expect(formatChanged("2026-12-30T00:05:00Z")).toBe("30 Dec, 00:05 UTC");
});
