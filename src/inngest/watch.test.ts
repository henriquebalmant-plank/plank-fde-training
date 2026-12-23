import { InngestTestEngine } from "@inngest/test";
import { beforeEach, describe, expect, test } from "vitest";

import { watch } from "@/inngest/watch";
import { query } from "@/lib/db";
import { listNotifications } from "@/lib/notify";
import { recordTrace } from "@/lib/tracing";

/** Stores this many model calls; the first `failed` of them failed. */
async function calls(count: number, { failed = 0, dollars = 0 } = {}) {
  for (let i = 0; i < count; i++) {
    const ok = i >= failed;
    await recordTrace(query, {
      tenant: "a-visitor",
      name: "chat",
      model: "claude-haiku-5-5",
      input: 1000,
      output: 100,
      cached: 0,
      dollars,
      ms: 900,
      ok,
      error: ok ? null : "APICallError 529",
    });
  }
}

/** Moves every stored call back in time. */
const age = (hours: number) =>
  query("update traces set at = now() - $1 * interval '1 hour'", [hours]);

/** Runs the whole function, and gives its result and its steps' ids. */
async function run() {
  const engine = new InngestTestEngine({ function: watch });
  const { result, error, ctx } = await engine.execute({
    events: [{ name: "watch/requested", data: {} }],
  });
  expect(error).toBeUndefined();
  // The function runs again from the top after each step, so ids repeat.
  const ran = (ctx.step.run as unknown as { mock: { calls: [string][] } }).mock
    .calls;
  return { result, steps: [...new Set(ran.map(([id]) => id))] };
}

/** The stored notifications without ids and times, oldest first. */
const sent = async () =>
  (await listNotifications())
    .map(({ recipient, message, link }) => ({ recipient, message, link }))
    .reverse();

beforeEach(async () => {
  await query("delete from notifications");
  await query("delete from traces");
});

describe("watch", () => {
  test("runs every hour, and on request", () => {
    expect(watch.opts.triggers).toMatchObject([
      { cron: "0 * * * *" },
      { event: "watch/requested" },
    ]);
  });

  test("tells ops about 11 calls that fail too often and cost too much", async () => {
    await calls(11, { failed: 2, dollars: 0.5 });

    const { result, steps } = await run();

    expect(result).toEqual({ alerts: 2 });
    expect(steps).toEqual(["check", "alert-1", "alert-2"]);
    expect(await sent()).toEqual([
      {
        recipient: "ops",
        message: "2 of 11 model calls failed in the last hour (18.2%).",
        link: "/admin/traces",
      },
      {
        recipient: "ops",
        message:
          "Model calls cost $5.50 in the last 24 hours, over the $5.00 budget.",
        link: "/admin/traces",
      },
    ]);
  });

  test("says nothing about 9 calls, even when all of them failed", async () => {
    await calls(9, { failed: 9 });
    expect((await run()).steps).toEqual(["check"]);
    expect(await sent()).toEqual([]);
  });

  test("says nothing when exactly 10% failed", async () => {
    await calls(10, { failed: 1 });
    expect((await run()).result).toEqual({ alerts: 0 });
  });

  test("says nothing when the day cost exactly the budget", async () => {
    await calls(10, { dollars: 0.5 });
    expect((await run()).result).toEqual({ alerts: 0 });
  });

  test("counts failures for an hour and spend for a day", async () => {
    await calls(11, { failed: 11, dollars: 1 });

    await age(2);
    expect((await run()).result).toEqual({ alerts: 1 });
    expect((await sent())[0].message).toContain("cost $11.00");

    await age(25);
    expect((await run()).result).toEqual({ alerts: 0 });
  });

  test("says nothing without any calls", async () => {
    expect((await run()).result).toEqual({ alerts: 0 });
  });
});
