import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { query } from "@/lib/db";
import { fakeGithub } from "@/lib/fixtures/github";
import { signInAs } from "@/lib/fixtures/signed-in";
import { createRequest } from "@/lib/requests";
import { lastSync, listTickets } from "@/lib/tickets";

import { syncNow } from "./actions";

const { config, connect, refresh } = vi.hoisted(() => ({
  config: {
    databaseUrl: "memory://",
    customer: "acme",
    github: {} as { token?: string; repo?: string },
  },
  connect: vi.fn(),
  refresh: vi.fn(),
}));
vi.mock("@/lib/config", () => ({ config }));
vi.mock("@/lib/github", async (original) => ({
  ...(await original<typeof import("@/lib/github")>()),
  githubConnect: () => connect,
}));
vi.mock("next/headers", async () => {
  const fixture = await import("@/lib/fixtures/signed-in");
  return fixture.nextHeaders;
});
// refresh only works inside a real Server Action.
vi.mock("next/cache", async (original) => ({
  ...(await original<typeof import("next/cache")>()),
  refresh,
}));

const SOURCE = "github";

const press = (mode: string) => {
  const form = new FormData();
  form.set("mode", mode);
  return syncNow("idle", form);
};

beforeEach(async () => {
  await signInAs("agent");
  await query("delete from requests");
  await query("delete from tickets");
  await query("delete from syncs");
  config.github = { token: "a-token", repo: "acme/desk" };
  connect.mockReset();
  refresh.mockReset();
});

afterEach(() => {
  vi.restoreAllMocks();
});

test("pulls the tickets and refreshes the page", async () => {
  const github = fakeGithub();
  github.add({ title: "Printer jam" });
  connect.mockImplementation(github.connect);

  expect(await press("sync")).toBe("pulled");

  expect(await listTickets(query)).toHaveLength(1);
  expect(refresh).toHaveBeenCalledOnce();
});

test("Sync now also brings WorkBot's own requests", async () => {
  connect.mockImplementation(fakeGithub().connect);
  await createRequest({
    title: "Order 2 badges",
    details: "For the new hires.",
    team: "operations",
  });

  expect(await press("sync")).toBe("pulled");

  expect(await listTickets(query, "workbot")).toHaveLength(1);
});

test("Reconcile now drops an issue that vanished, and Sync now doesn't", async () => {
  const github = fakeGithub();
  github.add({ title: "Printer jam" });
  github.add({ title: "New badge" });
  connect.mockImplementation(github.connect);
  await press("sync");
  github.remove(1);

  await press("sync");
  expect(await listTickets(query)).toHaveLength(2);

  expect(await press("reconcile")).toBe("pulled");
  expect(await listTickets(query)).toHaveLength(1);
});

test("a pull that fails keeps the copy and its time, and says so", async () => {
  const github = fakeGithub();
  github.add({ title: "Printer jam" });
  connect.mockImplementation(github.connect);
  await press("sync");
  const before = await lastSync(query, SOURCE);
  refresh.mockReset();
  connect.mockRejectedValue(new Error("token authentication failed"));
  const log = vi.spyOn(console, "error").mockImplementation(() => {});

  expect(await press("sync")).toBe("failed");

  expect(await listTickets(query)).toHaveLength(1);
  expect(await lastSync(query, SOURCE)).toEqual(before);
  expect(refresh).toHaveBeenCalledOnce();
  expect(log).toHaveBeenCalledWith(
    "Pulling the tickets failed:",
    "token authentication failed",
  );
});

test("does nothing without a ticketing system", async () => {
  config.github = { repo: "acme/desk" };

  expect(await press("sync")).toBe("idle");

  expect(connect).not.toHaveBeenCalled();
  expect(refresh).not.toHaveBeenCalled();
});
