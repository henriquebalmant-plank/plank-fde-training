import { beforeEach, describe, expect, test, vi } from "vitest";

import { query } from "./db";
import { fakeGithub } from "./fixtures/github";
import { withMcp } from "./mcp";
import {
  findTickets,
  issuePages,
  lastSync,
  listTickets,
  once,
  pullTickets,
  receiveTicket,
} from "./tickets";
import { fromIssue, upsertTicket, type Ticket } from "./unified";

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
        id: "github#1",
        source: "github",
        key: "1",
        title: "Light out in bay 4",
        body: "It flickers.",
        state: "open",
        assignee: "sam",
        team: null,
        labels: ["facilities"],
        link: "https://github.com/acme/desk/issues/1",
        updatedAt: "2026-12-01T09:01:00Z",
        raw: expect.objectContaining({ number: 1, labels: ["facilities"] }),
        applied: [],
      },
      expect.objectContaining({
        key: "2",
        state: "closed",
        body: "",
        assignee: null,
        labels: [],
      }),
    ]);
    expect(second.map((ticket) => ticket.key)).toEqual(["3"]);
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

    expect(found.map((t) => [t.key, t.state])).toEqual([
      ["3", "open"],
      ["1", "closed"],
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
  const SOURCE = "github";
  const pullWith = (
    github: ReturnType<typeof fakeGithub>,
    options?: { full?: boolean },
  ) =>
    withMcp(github.connect, (mcp) =>
      pullTickets(query, mcp, github.repo, options),
    );
  const pull = async (github: ReturnType<typeof fakeGithub>) =>
    (await pullWith(github)).count;
  const reconcile = (github: ReturnType<typeof fakeGithub>) =>
    pullWith(github, { full: true });

  const logged = () =>
    query<{ kind: string; id: string; lag: number | null }>(
      `select kind, ticket_id as id, lag_seconds as lag from sync_log order by id`,
    );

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
    await query("delete from sync_log");
  });

  test("the first pull gets all 3 issues over 2 pages, without since", async () => {
    const { github, count } = await pulledOnce();

    expect(count).toBe(3);
    const calls = github.callsTo("list_issues");
    // One per page of open issues, and one that finds no closed ones.
    expect(calls.map(({ state }) => state)).toEqual(["OPEN", "OPEN", "CLOSED"]);
    for (const call of calls) expect(call).not.toHaveProperty("since");
    const tickets = await listTickets(query);
    expect(tickets.map((ticket) => ticket.key)).toEqual(["3", "2", "1"]);
    expect(tickets[2]).toEqual({
      id: "github#1",
      source: SOURCE,
      key: "1",
      title: "One",
      body: "",
      state: "open",
      assignee: "sam",
      team: null,
      labels: ["it"],
      link: "https://github.com/acme/desk/issues/1",
      updatedAt: "2026-12-01T09:01:00.000Z",
      applied: [],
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
    expect(tickets.map((t) => [t.key, t.state, t.assignee])).toEqual([
      ["1", "closed", null],
      ["3", "open", null],
      ["2", "open", null],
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
      "update tickets set state = 'closed', updated_at = now() where key = '3'",
    );
    await query("update tickets set updated_at = '2026-11-01' where key < '3'");
    // As if this pull had read the newest time before the other one stored it.
    const late: typeof query = async (text, params) =>
      text.includes("max(updated_at)")
        ? ([{ newest: null }] as never)
        : query(text, params);

    await withMcp(github.connect, (mcp) => pullTickets(late, mcp, github.repo));

    const [three] = await listTickets(query);
    expect([three.key, three.state]).toEqual(["3", "closed"]);
  });

  test("WorkBot's own tickets don't move the pull's starting time", async () => {
    await pulledOnce();
    await query(
      "update tickets set id = 'workbot#1', source = 'workbot', updated_at = now() where key = '3'",
    );
    const github = fakeGithub();
    github.add({ title: "Four" });

    await pull(github);

    const [{ since }] = github.callsTo("list_issues");
    expect(since).toBe("2026-12-01T09:02:00.000Z");
    expect(await listTickets(query, "workbot")).toHaveLength(1);
  });

  test("a webhook that comes before the first pull doesn't cut it short", async () => {
    const github = fakeGithub();
    github.add({ title: "Old" });
    const issue = github.add({ title: "New" });
    await receiveTicket(query, fromIssue(github.repo, issue));

    expect(await pull(github)).toBe(2);

    expect(await listTickets(query)).toHaveLength(2);
  });

  test("logs a pull's lag only for a change, and none for the first pull", async () => {
    const { github } = await pulledOnce();
    expect(await logged()).toEqual([]);

    // The newest ticket comes again, unchanged.
    expect(await pull(github)).toBe(1);
    expect(await logged()).toEqual([]);

    github.setClock(new Date(Date.now() - 135_000).toISOString());
    github.change(1, { state: "CLOSED" }); // 75 seconds ago
    await pull(github);
    const [row, ...rest] = await logged();
    expect(row).toMatchObject({ kind: "pull", id: "github#1" });
    expect(row.lag).toBeGreaterThanOrEqual(75);
    expect(row.lag).toBeLessThan(85);
    expect(rest).toEqual([]);
  });

  test("a full pull mends a change the pulls can't see, and drops what is gone", async () => {
    const { github } = await pulledOnce();
    // Its webhook got lost, and then a later change moved the starting time.
    github.change(1, { state: "CLOSED" });
    const later = github.add({ title: "Four" });
    await receiveTicket(query, fromIssue(github.repo, later));
    github.remove(2);
    await pull(github);
    const before = await listTickets(query);
    expect(before.find(({ key }) => key === "1")?.state).toBe("open");
    await query("delete from sync_log");

    expect(await reconcile(github)).toEqual({ count: 3, missed: 1, gone: 1 });

    const after = await listTickets(query);
    expect(after.map(({ key, state }) => [key, state])).toEqual([
      ["4", "open"],
      ["1", "closed"],
      ["3", "open"],
    ]);
    expect(await logged()).toEqual([
      { kind: "missed", id: "github#1", lag: null },
      { kind: "gone", id: "github#2", lag: null },
    ]);
    // Nothing is left to find.
    expect(await reconcile(github)).toEqual({ count: 3, missed: 0, gone: 0 });
  });

  test("a full pull stores every row again, also the unchanged ones", async () => {
    const { github } = await pulledOnce();
    // Rows of Day 27 have neither the issue's record nor what the rules set.
    await query("update tickets set raw = null, team = 'finance'");

    expect(await reconcile(github)).toEqual({ count: 3, missed: 0, gone: 0 });

    const rows = await query(
      "select raw ->> 'title' as title, team from tickets order by key",
    );
    expect(rows).toEqual([
      { title: "One", team: null },
      { title: "Two", team: null },
      { title: "Three", team: null },
    ]);
  });

  test("a full pull counts an issue the copy never had as missed", async () => {
    const { github } = await pulledOnce();
    await query("delete from tickets where key = '1'");

    expect(await reconcile(github)).toEqual({ count: 3, missed: 1, gone: 0 });
  });

  test("a full pull that stops halfway drops nothing", async () => {
    const { github } = await pulledOnce();
    github.remove(1);

    await expect(
      withMcp(github.connect, (mcp) => {
        const call: typeof mcp.call = async (name, args) => {
          if (args?.state === "CLOSED") throw new Error("502 Bad Gateway");
          return mcp.call(name, args);
        };
        return pullTickets(query, { call }, github.repo, { full: true });
      }),
    ).rejects.toThrow("502");

    expect(await listTickets(query)).toHaveLength(3);
    expect(await logged()).toEqual([]);
  });

  test("a full pull keeps a row that is newer than its start", async () => {
    const { github } = await pulledOnce();
    // A webhook brings an issue that was made after the lists were read.
    await receiveTicket(
      query,
      fromIssue(github.repo, {
        number: 9,
        title: "Just made",
        state: "open",
        updated_at: new Date(Date.now() + 60_000).toISOString(),
      }),
    );

    expect((await reconcile(github)).gone).toBe(0);

    expect(await listTickets(query)).toHaveLength(4);
  });

  test("a full pull keeps an issue that is reopened between its two lists", async () => {
    const { github } = await pulledOnce();
    github.change(1, { state: "CLOSED" });
    await pull(github);

    const { gone } = await withMcp(github.connect, (mcp) => {
      const call: typeof mcp.call = async (name, args) => {
        if (args?.state === "CLOSED") {
          github.setClock(new Date().toISOString());
          if (github.issues[0].state === "CLOSED") {
            github.change(1, { state: "OPEN" });
          }
        }
        return mcp.call(name, args);
      };
      return pullTickets(query, { call }, github.repo, { full: true });
    });

    expect(gone).toBe(0);
    const tickets = await listTickets(query);
    expect(tickets.find(({ key }) => key === "1")?.state).toBe("open");
  });

  test("a full pull leaves WorkBot's own tickets alone", async () => {
    const { github } = await pulledOnce();
    await query(
      "update tickets set id = 'workbot#1', source = 'workbot' where key = '1'",
    );
    github.remove(1);

    expect((await reconcile(github)).gone).toBe(0);

    expect(await listTickets(query, "workbot")).toHaveLength(1);
  });
});

describe("findTickets", () => {
  beforeEach(async () => {
    await query("delete from tickets");
    await store(1, "Light out in bay 4", "It flickers.", "closed");
    await store(2, "Printer jam", "Near the light switch.");
    await store(3, "Discount shows 100%", "The field is unit_price.");
    await store(4, "Bay 4 light is out", "Since Monday.");
  });

  async function store(
    number: number,
    title: string,
    body: string,
    state = "open",
  ) {
    await upsertTicket(
      query,
      fromIssue("acme/desk", {
        number,
        title,
        body,
        state,
        labels: ["facilities"],
        updated_at: `2026-12-01T09:0${number}:00Z`,
      }),
    );
  }

  const numbers = async (words: string) =>
    (await findTickets(query, words)).map((ticket) => Number(ticket.key));

  test("looks in titles and bodies: most words first, then open ones", async () => {
    expect(await numbers("LIGHT, bay")).toEqual([4, 1, 2]);
  });

  test("gives the ticket in its one shape", async () => {
    expect(await findTickets(query, "jam")).toEqual([
      {
        id: "github#2",
        source: "github",
        key: "2",
        title: "Printer jam",
        body: "Near the light switch.",
        state: "open",
        assignee: null,
        team: "operations",
        labels: ["facilities"],
        link: "https://github.com/acme/desk/issues/2",
        updatedAt: "2026-12-01T09:02:00.000Z",
        applied: [
          {
            rule: "ticket-operations",
            field: "team",
            from: null,
            to: "operations",
          },
        ],
      },
    ]);
  });

  test("finds WorkBot's own requests beside the issues", async () => {
    await query(
      "update tickets set id = 'workbot#2', source = 'workbot' where key = '2'",
    );
    const found = await findTickets(query, "light");
    expect(found.map((ticket) => ticket.id)).toContain("workbot#2");
    expect(found.map((ticket) => ticket.id)).toContain("github#4");
  });

  test("takes %, _ and \\ as plain characters", async () => {
    expect(await numbers("100%")).toEqual([3]);
    expect(await numbers("%")).toEqual([3]);
    expect(await numbers("unit_price")).toEqual([3]);
    for (const words of ["p_inter", "\\", "l%t"]) {
      expect(await numbers(words)).toEqual([]);
    }
  });

  test("finds nothing for no match, and for no words", async () => {
    expect(await numbers("elevator")).toEqual([]);
    expect(await numbers(" ?! ")).toEqual([]);
  });
});

describe("once", () => {
  const filing = { number: 7, link: "https://github.com/acme/desk/issues/7" };
  const write = vi.fn(async () => filing);
  const find = vi.fn(async (): Promise<typeof filing | undefined> => undefined);
  const run = () => once(query, "issue", "REQ-1", write, find);
  const rows = () => query("select number, link from filings");

  beforeEach(async () => {
    await query("delete from filings");
    write.mockReset().mockResolvedValue(filing);
    find.mockReset().mockResolvedValue(undefined);
  });

  const age = (minutes: number) =>
    query(
      `update filings set claimed_at = claimed_at - interval '${minutes} minutes'`,
    );

  test("two calls that take over a stale claim together write once", async () => {
    await query("insert into filings (kind, key) values ('issue', 'REQ-1')");
    await age(6);

    const outcomes = await Promise.all([run(), run()]);

    expect(outcomes.map((o) => o.status).sort()).toEqual(["in flight", "made"]);
    expect(find).toHaveBeenCalledTimes(2);
    expect(write).toHaveBeenCalledTimes(1);
  });

  test("a second takeover still looks back to the first claim", async () => {
    await query(
      "insert into filings (kind, key, created_at) values ('issue', 'REQ-1', '2026-12-01T09:00:00Z')",
    );
    await age(6);
    write.mockRejectedValue(new Error("lost"));
    find
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new Error("down"));
    await expect(run()).rejects.toThrow("lost");
    await age(6);
    find.mockResolvedValue(filing);

    expect(await run()).toEqual({ status: "repeat", ...filing });
    expect(find).toHaveBeenLastCalledWith(new Date("2026-12-01T09:00:00Z"));
  });

  test("keeps the claim when the write threw and the look failed too", async () => {
    write.mockRejectedValueOnce(new Error("lost"));
    find.mockRejectedValueOnce(new Error("down"));

    await expect(run()).rejects.toThrow(/^lost\. .*same key in 5 minutes/);
    expect(await run()).toEqual({ status: "in flight" });
    expect(write).toHaveBeenCalledTimes(1);
  });

  test("keeps the claim when the write was made but not recorded", async () => {
    const db = (async (text: string, params?: unknown[]) => {
      if (text.startsWith("update filings set number")) {
        throw new Error("database gone");
      }
      return query(text, params);
    }) as typeof query;

    await expect(once(db, "issue", "REQ-1", write, find)).rejects.toThrow(
      "database gone",
    );
    expect(await rows()).toEqual([{ number: null, link: null }]);
  });
});
