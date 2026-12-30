import { describe, expect, test } from "vitest";

import { fakeGithub } from "./fixtures/github";
import { withMcp } from "./mcp";
import { issuePages, type Ticket } from "./tickets";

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
