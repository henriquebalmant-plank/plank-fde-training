import { beforeEach, describe, expect, test } from "vitest";

import { query } from "./db";
import { fakeGithub } from "./fixtures/github";
import { withMcp } from "./mcp";
import {
  issuePages,
  lastSync,
  listTickets,
  pullTickets,
  type Ticket,
} from "./tickets";

/** The pages of the fake's issues. */
function pages(github: ReturnType<typeof fakeGithub>, since?: string) {
  return withMcp(github.connect, async (mcp) => {
    const all: Ticket[][] = [];
    const options = { repo: github.repo, since };
    for await (const page of issuePages(mcp, options)) all.push(page);
    return all;
  });
}

describe("issuePages", () => {
  test("gives every issue in one shape, a page at a time", async () => {
    const github = fakeGithub();
    github.add({
      title: "Light out in bay 4",
      body: "It flickers.",
      labels: ["facilities"],
      assignees: ["sam"],
    });
    github.add({ title: "Printer jam", state: "CLOSED" });
    github.add({ title: "New badge" });

    const [first, second, ...rest] = await pages(github);

    expect(first).toEqual([
      {
        id: "acme/desk#1",
        source: "github:acme/desk",
        number: 1,
        title: "Light out in bay 4",
        body: "It flickers.",
        state: "open",
        assignee: "sam",
        labels: ["facilities"],
        link: "https://github.com/acme/desk/issues/1",
        updatedAt: "2026-12-01T09:01:00Z",
      },
      expect.objectContaining({
        number: 2,
        state: "closed",
        body: "",
        assignee: null,
        labels: [],
      }),
    ]);
    expect(second.map((ticket) => ticket.number)).toEqual([3]);
    expect(rest).toEqual([]);
    const [one, two] = github.callsTo("list_issues");
    expect(one).toEqual({
      owner: "acme",
      repo: "desk",
      orderBy: "UPDATED_AT",
      direction: "ASC",
      perPage: 100,
    });
    expect(two).toEqual({ ...one, after: "2" });
  });

  test("with since, gives what changed then or later, the oldest first", async () => {
    const github = fakeGithub();
    for (const title of ["One", "Two", "Three"]) github.add({ title });
    const since = github.issues[2].updated_at;
    github.change(1, { state: "CLOSED" });

    const found = (await pages(github, since)).flat();

    expect(found.map((t) => [t.number, t.state])).toEqual([
      [3, "open"],
      [1, "closed"],
    ]);
    expect(github.callsTo("list_issues")[0]).toMatchObject({ since });
  });

  test("gives one empty page for a repository without issues", async () => {
    expect(await pages(fakeGithub())).toEqual([[]]);
  });

  test("throws GitHub's message for a repository it can't find", async () => {
    const github = fakeGithub();
    const work = withMcp(github.connect, (mcp) =>
      issuePages(mcp, { repo: "acme/gone" }).next(),
    );
    await expect(work).rejects.toThrow("Could not resolve to a Repository.");
  });
});

describe("pullTickets", () => {
  const SOURCE = "github:acme/desk";
  const pull = (github: ReturnType<typeof fakeGithub>) =>
    withMcp(github.connect, (mcp) => pullTickets(query, mcp, github.repo));

  /** Three issues, pulled once. */
  async function pulledOnce() {
    const github = fakeGithub();
    github.add({ title: "One", labels: ["it"], assignees: ["sam"] });
    github.add({ title: "Two" });
    github.add({ title: "Three" });
    const count = await pull(github);
    return { github, count };
  }

  beforeEach(async () => {
    await query("delete from tickets");
    await query("delete from syncs");
  });

  test("the first pull gets all 3 issues over 2 pages, without since", async () => {
    const { github, count } = await pulledOnce();

    expect(count).toBe(3);
    const calls = github.callsTo("list_issues");
    expect(calls).toHaveLength(2);
    for (const call of calls) expect(call).not.toHaveProperty("since");
    const tickets = await listTickets(query);
    expect(tickets.map((ticket) => ticket.number)).toEqual([3, 2, 1]);
    expect(tickets[2]).toEqual({
      id: "acme/desk#1",
      source: SOURCE,
      number: 1,
      title: "One",
      body: "",
      state: "open",
      assignee: "sam",
      labels: ["it"],
      link: "https://github.com/acme/desk/issues/1",
      updatedAt: "2026-12-01T09:01:00.000Z",
    });
    expect((await lastSync(query, SOURCE))?.count).toBe(3);
  });

  test("the next pull asks since the newest change, and updates what closed", async () => {
    const { github } = await pulledOnce();
    const newest = github.issues[2].updated_at;
    github.change(1, { state: "CLOSED", assignees: [] });
    github.calls.length = 0;

    // The newest of the last pull comes again, with the one that closed.
    expect(await pull(github)).toBe(2);

    const [{ since }] = github.callsTo("list_issues");
    expect(Date.parse(String(since))).toBe(Date.parse(newest));
    const tickets = await listTickets(query);
    expect(tickets.map((t) => [t.number, t.state, t.assignee])).toEqual([
      [1, "closed", null],
      [3, "open", null],
      [2, "open", null],
    ]);
  });

  test("a pull of nothing still records its time", async () => {
    const github = fakeGithub();
    await pull(github);
    await query("update syncs set pulled_at = now() - interval '1 day'");

    expect(await pull(github)).toBe(0);

    const sync = await lastSync(query, SOURCE);
    expect(sync?.count).toBe(0);
    expect(Date.now() - sync!.pulledAt.getTime()).toBeLessThan(60_000);
  });

  test("an older answer that arrives late doesn't undo a newer one", async () => {
    const { github } = await pulledOnce();
    await query(
      "update tickets set state = 'closed', updated_at = now() where number = 3",
    );
    await query(
      "update tickets set updated_at = '2026-11-01' where number < 3",
    );
    // As if this pull had read the newest time before the other one stored it.
    const late: typeof query = async (text, params) =>
      text.includes("max(updated_at)")
        ? ([{ newest: null }] as never)
        : query(text, params);

    await withMcp(github.connect, (mcp) => pullTickets(late, mcp, github.repo));

    const [three] = await listTickets(query);
    expect([three.number, three.state]).toEqual([3, "closed"]);
  });

  test("keeps each source's tickets and pulls apart", async () => {
    await pulledOnce();
    const other = fakeGithub("acme/shop");
    other.add({ title: "Sign fell down" });

    await pull(other);

    expect(other.callsTo("list_issues")[0]).not.toHaveProperty("since");
    expect(await listTickets(query)).toHaveLength(4);
    expect(await listTickets(query, "github:acme/shop")).toHaveLength(1);
    expect((await lastSync(query, SOURCE))?.count).toBe(3);
    expect(await lastSync(query, "github:acme/none")).toBeUndefined();
  });
});
