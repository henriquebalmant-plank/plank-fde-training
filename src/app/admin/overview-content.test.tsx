import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test } from "vitest";

import { OverviewContent } from "@/app/admin/overview-content";
import { STATUS_BADGE } from "@/app/requests/request-badges";
import { Badge } from "@/components/ui/badge";
import type { Status, WorkRequest } from "@/lib/request-model";

function request(n: number, status: Status = "open"): WorkRequest {
  return {
    id: `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`,
    title: `Request ${n}`,
    details: "Details",
    team: "finance",
    priority: "medium",
    status,
    createdAt: new Date(Date.UTC(2026, 0, n)).toISOString(),
  };
}

/** The label and count shown on the card for one status. */
function card(html: string, status: Status) {
  const match = html.match(
    new RegExp(
      `data-status="${status}".*?data-slot="card-title"[^>]*>([^<]+)<.*?<p[^>]*>(\\d+)</p>`,
    ),
  );
  return match && { label: match[1], count: Number(match[2]) };
}

describe("OverviewContent", () => {
  test("shows a card with the count for each status, in order", () => {
    const html = renderToStaticMarkup(
      <OverviewContent
        requests={[request(3, "done"), request(2), request(1)]}
      />,
    );

    expect(card(html, "open")).toEqual({ label: "Open", count: 2 });
    expect(card(html, "in_progress")).toEqual({
      label: "In progress",
      count: 0,
    });
    expect(card(html, "done")).toEqual({ label: "Done", count: 1 });
    expect(html.indexOf('data-status="open"')).toBeLessThan(
      html.indexOf('data-status="in_progress"'),
    );
    expect(html.indexOf('data-status="in_progress"')).toBeLessThan(
      html.indexOf('data-status="done"'),
    );
  });

  test("lists at most the 5 latest requests with team and status", () => {
    const requests = [7, 6, 5, 4, 3, 2, 1].map((n) => request(n));
    const html = renderToStaticMarkup(<OverviewContent requests={requests} />);

    for (const n of [7, 6, 5, 4, 3]) expect(html).toContain(`Request ${n}<`);
    expect(html).not.toContain("Request 2<");
    expect(html).not.toContain("Request 1<");
    expect(html).toContain("Finance");
    expect(html).not.toContain("No requests yet.");
  });

  test("links each latest request to its page", () => {
    const requests = [6, 5, 4, 3, 2, 1].map((n) => request(n));
    const html = renderToStaticMarkup(<OverviewContent requests={requests} />);

    for (const { id } of requests.slice(0, 5)) {
      expect(html).toContain(`href="/requests/${id}"`);
    }
    expect(html).not.toContain(`href="/requests/${requests[5].id}"`);
  });

  test("gives each status the badge it has on the requests list", () => {
    const html = renderToStaticMarkup(
      <OverviewContent requests={[request(2), request(1, "done")]} />,
    );
    const badges = [...html.matchAll(/<span[^>]*data-slot="badge"[^>]*>/g)].map(
      ([tag]) => tag.match(/class="([^"]*)"/)?.[1],
    );

    expect(badges).toEqual(
      (["open", "done"] as const).map(
        (status) =>
          renderToStaticMarkup(<Badge variant={STATUS_BADGE[status]} />).match(
            /class="([^"]*)"/,
          )?.[1],
      ),
    );
    expect(badges[0]).not.toBe(badges[1]);
  });

  test("shows zero counts and an empty state when there are no requests", () => {
    const html = renderToStaticMarkup(<OverviewContent requests={[]} />);

    expect(card(html, "open")?.count).toBe(0);
    expect(card(html, "in_progress")?.count).toBe(0);
    expect(card(html, "done")?.count).toBe(0);
    expect(html).toContain("No requests yet.");
    expect(html).toContain('href="/requests"');
  });
});
