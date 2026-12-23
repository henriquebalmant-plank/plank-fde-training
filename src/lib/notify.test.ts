import { beforeEach, expect, test } from "vitest";

import { query } from "@/lib/db";
import { listNotifications, notify } from "@/lib/notify";

beforeEach(async () => {
  await query("delete from notifications");
});

test("keeps the recipient, the message and the link", async () => {
  await notify("finance", "An invoice was filed.", "/requests/1");

  expect(await listNotifications()).toEqual([
    {
      id: expect.any(String),
      recipient: "finance",
      message: "An invoice was filed.",
      link: "/requests/1",
      createdAt: expect.any(Date),
    },
  ]);
});

test("lists the newest first, up to the limit", async () => {
  // One moment for all, so the ids decide; past 9, text order would be wrong.
  await query(
    `insert into notifications (recipient, message, link, created_at)
     select 'reviewers', 'Message ' || n, '/admin/inbox', now()
     from generate_series(1, 60) as n order by n`,
  );

  const messages = async (limit?: number) =>
    (await listNotifications(limit)).map(({ message }) => message);

  expect(await messages()).toEqual(
    Array.from({ length: 50 }, (_, i) => `Message ${60 - i}`),
  );
  expect(await messages(2)).toEqual(["Message 60", "Message 59"]);
});
