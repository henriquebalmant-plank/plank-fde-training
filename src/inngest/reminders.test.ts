import { InngestTestEngine } from "@inngest/test";
import { beforeEach, describe, expect, test } from "vitest";

import { reminders } from "@/inngest/reminders";
import { query } from "@/lib/db";
import { receive, updateItem } from "@/lib/inbox";
import type { InboxStatus } from "@/lib/inbox-model";
import { listNotifications } from "@/lib/notify";
import type { Status, Team } from "@/lib/request-model";
import { createRequest, updateRequestStatus } from "@/lib/requests";

/** A document that arrived this many hours ago. */
async function documentFrom(hours: number, name: string, status: InboxStatus) {
  const { id } = await receive({
    name,
    mediaType: "application/pdf",
    data: new TextEncoder().encode("%PDF-1.7"),
  });
  await updateItem(id, { status });
  await query(
    "update inbox set created_at = now() - $2 * interval '1 hour' where id = $1",
    [id, hours],
  );
  return id;
}

/** A request made this many days ago. */
async function requestFrom(
  days: number,
  title: string,
  team: Team,
  status: Status = "open",
) {
  const created = await createRequest({ title, details: "Details.", team });
  if (!created.success) throw new Error("setup failed");
  const { id } = created.request;
  await updateRequestStatus(id, status);
  await query(
    "update requests set created_at = now() - $2 * interval '1 day' where id = $1",
    [id, days],
  );
  return id;
}

/** Runs the whole function, and gives its result and its steps' ids. */
async function run() {
  const engine = new InngestTestEngine({ function: reminders });
  const { result, error, ctx } = await engine.execute({
    events: [{ name: "reminders/requested", data: {} }],
  });
  expect(error).toBeUndefined();
  // The function runs again from the top after each step, so ids repeat.
  const calls = (ctx.step.run as unknown as { mock: { calls: [string][] } })
    .mock.calls;
  return { result, steps: [...new Set(calls.map(([id]) => id))] };
}

/** The stored notifications without ids and times, oldest first. */
const sent = async () =>
  (await listNotifications())
    .map(({ recipient, message, link }) => ({ recipient, message, link }))
    .reverse();

beforeEach(async () => {
  await query("delete from notifications");
  await query("delete from inbox");
  await query("delete from requests");
});

describe("reminders", () => {
  test("runs at 09:00 UTC every day, and on request", () => {
    expect(reminders.opts.triggers).toMatchObject([
      { cron: "0 9 * * *" },
      { event: "reminders/requested" },
    ]);
  });

  test("reminds the reviewers once per document waiting over 24 hours", async () => {
    const older = await documentFrom(72, "older.pdf", "awaiting_review");
    const old = await documentFrom(25, "old.pdf", "awaiting_review");
    await documentFrom(23, "recent.pdf", "awaiting_review");
    await documentFrom(72, "filed.pdf", "stored");

    const { result, steps } = await run();

    expect(steps).toEqual([
      "find-waiting",
      `remind-${older}`,
      `remind-${old}`,
      "find-stale",
    ]);
    expect(await sent()).toEqual(
      ["older.pdf", "old.pdf"].map((name) => ({
        recipient: "reviewers",
        message: `${name} has waited over 24 hours for review.`,
        link: "/admin/inbox",
      })),
    );
    expect(result).toEqual({ waiting: 2, stale: 0 });
  });

  test("checks in with the team of each request open over 7 days", async () => {
    const id = await requestFrom(8, "New laptop", "operations");
    await requestFrom(6, "Recent", "design");
    await requestFrom(30, "Started", "design", "in_progress");
    await requestFrom(30, "Finished", "design", "done");

    const { result, steps } = await run();

    expect(steps).toEqual(["find-waiting", "find-stale", `check-in-${id}`]);
    expect(await sent()).toEqual([
      {
        recipient: "operations",
        message: '"New laptop" has been open for over 7 days.',
        link: `/requests/${id}`,
      },
    ]);
    expect(result).toEqual({ waiting: 0, stale: 1 });
  });

  test("sends nothing when nothing is late", async () => {
    await documentFrom(1, "recent.pdf", "awaiting_review");
    await requestFrom(1, "Recent", "design");

    const { steps } = await run();

    expect(steps).toEqual(["find-waiting", "find-stale"]);
    expect(await sent()).toEqual([]);
  });

  test("the find steps give the engine ids, not names or titles", async () => {
    const document = await documentFrom(25, "old.pdf", "awaiting_review");
    const request = await requestFrom(8, "New laptop", "operations");

    const engine = new InngestTestEngine({ function: reminders });
    const waiting = await engine.executeStep("find-waiting");
    const stale = await engine.executeStep("find-stale");

    expect(waiting.result).toEqual([document]);
    expect(stale.result).toEqual([request]);
  });

  test("skips what was dealt with after the find step", async () => {
    const document = await documentFrom(25, "old.pdf", "stored");
    const request = await requestFrom(8, "Done", "design", "done");

    const engine = new InngestTestEngine({
      function: reminders,
      steps: [
        { id: "find-waiting", handler: () => [document] },
        { id: "find-stale", handler: () => [request] },
      ],
    });
    const { error } = await engine.execute();

    expect(error).toBeUndefined();
    expect(await sent()).toEqual([]);
  });
});
