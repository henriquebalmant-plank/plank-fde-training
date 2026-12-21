import path from "node:path";
import { describe, expect, test } from "vitest";

import {
  fsPolicySource,
  searchPolicies,
  type PolicySource,
} from "./policy-files";

const source = fsPolicySource(path.join(process.cwd(), "content", "policies"));

describe("fsPolicySource", () => {
  test("lists every policy with slug, title and summary, by title", async () => {
    const list = await source.list();
    expect(list.map((p) => p.title)).toEqual(
      [...list.map((p) => p.title)].sort((a, b) => a.localeCompare(b)),
    );
    expect(list).toContainEqual({
      slug: "refunds",
      title: "Refunds",
      summary: expect.any(String),
    });
  });

  test("reads one policy's body", async () => {
    const policy = await source.read("refunds");
    expect(policy?.title).toBe("Refunds");
    expect(policy?.body).toContain("Up to $200 per refund without approval.");
  });

  test("returns undefined for a missing policy or a path-like slug", async () => {
    expect(await source.read("no-such-policy")).toBeUndefined();
    expect(await source.read("../package")).toBeUndefined();
  });
});

/** A PolicySource over `{ title: body }`; the slug is the lowercase title. */
function fakeSource(policies: Record<string, string>): PolicySource {
  const all = Object.entries(policies).map(([title, body]) => ({
    slug: title.toLowerCase(),
    title,
    team: "operations" as const,
    summary: "A summary.",
    updated: "2026-12-14",
    body,
  }));
  return {
    list: async () => all,
    read: async (slug) => all.find((p) => p.slug === slug),
  };
}

describe("searchPolicies", () => {
  test("counts a line once, however many words it has", async () => {
    const policies = fakeSource({
      Money: "## Limits\n\nA refund needs approval.\nAsk for approval first.",
    });
    expect(await searchPolicies("refund approval", policies)).toEqual([
      {
        slug: "money",
        title: "Money",
        score: 2,
        lines: ["A refund needs approval.", "Ask for approval first."],
      },
    ]);
  });

  test("counts each question word in the title 3 times", async () => {
    const policies = fakeSource({
      "Remote work": "Nothing here.",
      Leave: "Remote days.\nWork days.",
    });
    const matches = await searchPolicies("remote work", policies);
    expect(matches.map((m) => [m.title, m.score])).toEqual([
      ["Remote work", 6],
      ["Leave", 2],
    ]);
  });

  test("sorts equal scores by title", async () => {
    const policies = fakeSource({ Travel: "a budget", Expenses: "a budget" });
    const matches = await searchPolicies("budget", policies);
    expect(matches.map((m) => m.title)).toEqual(["Expenses", "Travel"]);
  });

  test("ignores case, repeated words and words under 3 characters", async () => {
    const policies = fakeSource({ Refunds: "It is up to us.\nREFUND it." });
    const matches = await searchPolicies("Is it a refund? Refund!", policies);
    expect(matches).toEqual([
      { slug: "refunds", title: "Refunds", score: 4, lines: ["REFUND it."] },
    ]);
  });

  test("returns nothing when no policy matches or no word is long enough", async () => {
    const policies = fakeSource({ Refunds: "Up to $200." });
    expect(await searchPolicies("parking", policies)).toEqual([]);
    expect(await searchPolicies("a? to!", policies)).toEqual([]);
  });

  test("ranks the refunds policy first for the $250 question", async () => {
    const [first] = await searchPolicies(
      "Can a support agent approve a $250 refund alone?",
      source,
    );
    expect(first.slug).toBe("refunds");
    expect(first.lines).toContain(
      "- Above $200, a support lead approves the refund in the ticket before it is issued.",
    );
  });
});
