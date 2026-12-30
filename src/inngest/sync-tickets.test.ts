import { InngestTestEngine } from "@inngest/test";
import { beforeEach, expect, test, vi } from "vitest";

import { syncTickets } from "@/inngest/sync-tickets";
import { query } from "@/lib/db";
import { fakeGithub } from "@/lib/fixtures/github";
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

const run = () =>
  new InngestTestEngine({ function: syncTickets }).execute({
    events: [{ name: "tickets/sync-requested", data: {} }],
  });

beforeEach(async () => {
  await query("delete from tickets");
  connect.mockReset();
});

test("runs every 15 minutes, and on request", () => {
  expect(syncTickets.opts.triggers).toMatchObject([
    { cron: "*/15 * * * *" },
    { event: "tickets/sync-requested" },
  ]);
});

test.each([{}, { token: "a-token" }, { repo: "acme/desk" }])(
  "skips with only %o configured",
  async (configured) => {
    github.current = configured;

    const { result, error } = await run();

    expect(error).toBeUndefined();
    expect(result).toEqual({ skipped: "not configured" });
    expect(connect).not.toHaveBeenCalled();
  },
);

test("pulls the tickets with a token and a repository", async () => {
  github.current = { token: "a-token", repo: "acme/desk" };
  const fake = fakeGithub();
  for (const title of ["One", "Two", "Three"]) fake.add({ title });
  connect.mockImplementation(fake.connect);

  const { result, error } = await run();

  expect(error).toBeUndefined();
  expect(result).toEqual({ pulled: 3 });
  expect(await listTickets(query)).toHaveLength(3);
});
