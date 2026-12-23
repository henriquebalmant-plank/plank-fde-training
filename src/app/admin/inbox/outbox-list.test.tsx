import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";

import { OutboxList } from "./outbox-list";

test("says when nothing was sent", () => {
  expect(renderToStaticMarkup(<OutboxList notifications={[]} />)).toContain(
    "Nothing sent yet.",
  );
});

test("lists who each message is for, its link and its time", () => {
  const createdAt = new Date("2026-12-23T09:00:00Z");
  const html = renderToStaticMarkup(
    <OutboxList
      notifications={[
        {
          id: "2",
          recipient: "reviewers",
          message: "Still waiting for a review: scan-0031.jpg",
          link: "/admin/inbox",
          createdAt,
        },
        {
          id: "1",
          recipient: "finance",
          message: "Still open after a week: Pay invoice 81",
          link: "/requests/1",
          createdAt,
        },
      ]}
    />,
  );

  expect(html).toMatch(/Reviewers<.*href="\/admin\/inbox"[^>]*>Still waiting/);
  expect(html).toMatch(/Finance<.*href="\/requests\/1"[^>]*>Still open/);
  expect(html).toContain("Dec 23, 09:00 UTC");
});
