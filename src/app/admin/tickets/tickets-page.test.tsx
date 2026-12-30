import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test, vi } from "vitest";

import { renderPage, signInAs } from "@/lib/fixtures/signed-in";
import type { StoredTicket } from "@/lib/tickets";

import TicketsPage from "./page";
import { SyncCards, type SyncCardsProps } from "./sync-cards";
import { SyncPanelView } from "./sync-panel";
import {
  formatAge,
  formatChanged,
  formatDuration,
  formatLag,
} from "./ticket-format";
import { TicketsTable } from "./tickets-table";

// The real action is server code.
vi.mock("./actions", () => ({ syncNow: vi.fn() }));
vi.mock("next/headers", async () => {
  const fixture = await import("@/lib/fixtures/signed-in");
  return fixture.nextHeaders;
});
vi.mock("@/lib/config", () => ({
  config: { customer: "acme", databaseUrl: "memory://", github: {} },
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

test("without configuration, the page names the variables and has no button", async () => {
  await signInAs("viewer");
  const { html } = await renderPage(<TicketsPage />);

  expect(html).toContain("Not configured. Set GITHUB_TOKEN and GITHUB_REPO");
  expect(html).not.toContain("<button");
});

describe("TicketsTable", () => {
  test("shows a ticket's title, link, labels, state, assignee and time", () => {
    const html = renderToStaticMarkup(
      <TicketsTable tickets={[ticket]} pulled canSync />,
    );

    expect(html).toContain('href="https://github.com/acme/desk/issues/7"');
    expect(html).toContain("Light out in bay 4</a>");
    expect(html).toContain("#7 · facilities · urgent");
    expect(html).toContain("Open</span>");
    expect(html).toContain("sam</td>");
    expect(html).toContain("28 Dec, 18:36 UTC");
  });

  test("shows the team's name after the number, when a ticket has one", () => {
    const html = renderToStaticMarkup(
      <TicketsTable
        tickets={[{ ...ticket, team: "finance" }]}
        pulled
        canSync
      />,
    );

    expect(html).toContain("#7 · Finance · facilities · urgent");
  });

  test("shows a closed ticket that nobody has", () => {
    const html = renderToStaticMarkup(
      <TicketsTable
        tickets={[{ ...ticket, state: "closed", assignee: null }]}
        pulled
        canSync
      />,
    );

    expect(html).toContain("Closed</span>");
    expect(html).toContain("Nobody</td>");
  });

  test("tells a copy never pulled from a repository without issues", () => {
    const note = (pulled: boolean, canSync = true) =>
      renderToStaticMarkup(
        <TicketsTable tickets={[]} pulled={pulled} canSync={canSync} />,
      );

    expect(note(false)).toContain(
      "No tickets yet. Press Sync now to pull them.",
    );
    expect(note(false, false)).toContain("An agent can pull them.");
    expect(note(true)).toContain("This repository has no issues.");
  });
});

describe("SyncPanelView", () => {
  const view = (props: Partial<Parameters<typeof SyncPanelView>[0]>) =>
    renderToStaticMarkup(
      <SyncPanelView
        assistant="WorkBot"
        canSync
        state="idle"
        action={vi.fn()}
        {...props}
      >
        <h1>Tickets</h1>
      </SyncPanelView>,
    );

  test("shows the copy's age and when WorkBot pulls", () => {
    const html = view({ age: "4 minutes ago" });

    expect(html).toContain(
      "Last pulled 4 minutes ago. WorkBot pulls every 15 minutes and reconciles every night.",
    );
    expect(html).not.toContain('role="alert"');
  });

  test("has a button for each mode", () => {
    const html = view({});

    expect(html).toMatch(/value="reconcile".*Reconcile now.*value="sync"/);
    expect(html).toContain("Sync now");
  });

  test("has no button for a viewer", () => {
    expect(view({ canSync: false })).not.toContain("<button");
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

describe("SyncCards", () => {
  /** The cards' text, a line per element. */
  const cards = (props: Partial<SyncCardsProps>) =>
    renderToStaticMarkup(
      <SyncCards
        copy={{ total: 62, open: 3 }}
        lag={{ webhook: 2, pull: 80 }}
        drift={{ missed: 1, gone: 0 }}
        cache={{ reads: 2, hitRate: 0.5, medianAgeSeconds: 250 }}
        {...props}
      />,
    )
      .split(/<[^>]+>/)
      .filter(Boolean);

  test("show the copy, the lag by path, the drift and the cache", () => {
    expect(cards({})).toEqual([
      ...["Copy", "62", "tickets, 3 of them open"],
      ...["Median lag", "by webhook", "2 s", "by pull", "80 s"],
      "Changes of the last 7 days",
      ...["Reconciliation", "missed", "1", "gone", "0"],
      "Found in the last day",
      ...["Page cache", "50%"],
      "hits in 2 reads. Median age served: 4 minutes.",
    ]);
  });

  test("before the first sync, say that there is nothing", () => {
    expect(
      cards({
        copy: { total: 0, open: 0 },
        lag: { webhook: null, pull: null },
        drift: { missed: 0, gone: 0 },
        cache: { reads: 0, hitRate: 0, medianAgeSeconds: null },
      }),
    ).toEqual([
      ...["Copy", "0", "tickets"],
      ...["Median lag", "by webhook", "None", "by pull", "None"],
      "No change in the last 7 days",
      ...["Reconciliation", "missed", "0", "gone", "0"],
      "Found in the last day",
      ...["Page cache", "None", "No reads yet"],
    ]);
  });

  test("use the singular for 1, and leave out an age that nobody was served", () => {
    const text = cards({
      copy: { total: 1, open: 1 },
      lag: { webhook: null, pull: 80 },
      cache: { reads: 1, hitRate: 0, medianAgeSeconds: null },
    });

    expect(text).toContain("ticket, open");
    expect(text).toContain("Changes of the last 7 days");
    expect(text).toContain("0%");
    expect(text).toContain("hits in 1 read.");
  });
});

test.each([
  [null, "None"],
  [0, "0 s"],
  [119.4, "119 s"],
  [120, "2 min"],
  [3 * 3600, "3 h"],
  [3 * 24 * 3600, "3 d"],
])("a lag of %s seconds is %s", (seconds, text) => {
  expect(formatLag(seconds)).toBe(text);
});

test.each([
  [59, "less than a minute"],
  [60, "1 minute"],
  [2 * 3600, "2 hours"],
  [24 * 3600, "1 day"],
])("%i seconds last %s", (seconds, text) => {
  expect(formatDuration(seconds)).toBe(text);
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
