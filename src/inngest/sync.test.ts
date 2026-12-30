import { InngestTestEngine } from "@inngest/test";
import { beforeEach, expect, test, vi } from "vitest";

import { reconcile, sync } from "@/inngest/sync";
import { query } from "@/lib/db";
import { saveDocument } from "@/lib/documents-store";
import { fakeGithub } from "@/lib/fixtures/github";
import { createRequest, updateRequestStatus } from "@/lib/requests";
import { listTickets } from "@/lib/tickets";

const { github, connect } = vi.hoisted(() => ({
  github: { current: {} as { token?: string; repo?: string } },
  connect: vi.fn(),
}));
vi.mock("@/lib/config", async (importOriginal) => {
  const { config } = await importOriginal<typeof import("@/lib/config")>();
  return {
    config: {
      ...config,
      get github() {
        return github.current;
      },
    },
  };
});
vi.mock("@/lib/github", async (original) => ({
  ...(await original<typeof import("@/lib/github")>()),
  githubConnect: () => connect,
}));

const start = (workflow: typeof sync | typeof reconcile, name: string) =>
  new InngestTestEngine({ function: workflow }).execute({
    events: [{ name, data: {} }],
  });
const runSync = () => start(sync, "tickets/sync-requested");
const runReconcile = () => start(reconcile, "tickets/reconcile-requested");

const contacts = () =>
  query("select id, name, email from contacts order by id");

/** A request that came as an email from Dana. */
async function storeRequest(): Promise<string> {
  const created = await createRequest({
    title: "Order 2 badges",
    details: "For the new hires.",
    team: "operations",
  });
  if (!created.success) throw created.error;
  const { id } = created.request;
  await saveDocument(id, {
    type: "email",
    data: {
      from: "Dana Whitlock <dana@example.com>",
      to: "office@example.com",
      subject: "Badges",
      intent: "request",
      actions: [],
      urgency: "low",
    },
    name: "badges.eml",
    confidence: {},
    review: [],
  });
  return id;
}

beforeEach(async () => {
  for (const table of ["tickets", "syncs", "contacts", "requests"]) {
    await query(`delete from ${table}`);
  }
  github.current = { token: "a-token", repo: "acme/desk" };
  connect.mockReset();
});

test("sync runs every 15 minutes, reconcile every night, both on request", () => {
  expect(sync.opts.triggers).toMatchObject([
    { cron: "*/15 * * * *" },
    { event: "tickets/sync-requested" },
  ]);
  expect(reconcile.opts.triggers).toMatchObject([
    { cron: "5 3 * * *" },
    { event: "tickets/reconcile-requested" },
  ]);
});

test("sync brings the issues, the requests and the contacts", async () => {
  const fake = fakeGithub();
  fake.add({ title: "One", assignees: ["Sam"] });
  fake.add({ title: "Two", assignees: ["Sam"] });
  connect.mockImplementation(fake.connect);
  const id = await storeRequest();

  const { result, error } = await runSync();

  expect(error).toBeUndefined();
  expect(result).toEqual({
    issues: { count: 2, missed: 0, gone: 0 },
    requests: 1,
    contacts: 2,
  });
  const tickets = await listTickets(query);
  expect(tickets.map((ticket) => ticket.id).sort()).toEqual([
    "github#1",
    "github#2",
    `workbot#${id}`,
  ]);
  expect(await contacts()).toEqual([
    {
      id: "document#dana@example.com",
      name: "Dana Whitlock",
      email: "dana@example.com",
    },
    { id: "github#sam", name: "Sam", email: null },
  ]);
});

test("the next sync brings a request's new status", async () => {
  connect.mockImplementation(fakeGithub().connect);
  const id = await storeRequest();
  await runSync();
  await updateRequestStatus(id, "done");

  await runSync();

  const [ticket, ...rest] = await listTickets(query, "workbot");
  expect(ticket.state).toBe("closed");
  expect(rest).toEqual([]);
});

test.each([{}, { token: "a-token" }, { repo: "acme/desk" }])(
  "with only %o configured, sync still maps requests and contacts",
  async (configured) => {
    github.current = configured;
    await storeRequest();

    const { result, error } = await runSync();

    expect(error).toBeUndefined();
    expect(result).toEqual({
      issues: { skipped: "not configured" },
      requests: 1,
      contacts: 1,
    });
    expect(await listTickets(query, "workbot")).toHaveLength(1);
    expect(await contacts()).toEqual([
      expect.objectContaining({ id: "document#dana@example.com" }),
    ]);
    expect(connect).not.toHaveBeenCalled();
  },
);

test("reconcile finds what changed behind the copy's back and what vanished", async () => {
  const fake = fakeGithub();
  for (const title of ["One", "Two", "Three"]) fake.add({ title });
  connect.mockImplementation(fake.connect);
  await runSync();
  // As if the last change to the first issue had never arrived.
  await query(
    "update tickets set title = 'Old', updated_at = '2026-11-01' where key = '1'",
  );
  fake.remove(2);

  const { result, error } = await runReconcile();

  expect(error).toBeUndefined();
  expect(result).toEqual({ issues: { count: 2, missed: 1, gone: 1 } });
  const tickets = await listTickets(query);
  expect(tickets.map(({ title }) => title)).toEqual(["Three", "One"]);
});

test("reconcile does nothing without a ticketing system", async () => {
  github.current = {};

  const { result } = await runReconcile();

  expect(result).toEqual({ issues: { skipped: "not configured" } });
  expect(connect).not.toHaveBeenCalled();
});
