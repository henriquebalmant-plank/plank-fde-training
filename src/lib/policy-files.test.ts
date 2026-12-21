import { describe, expect, test } from "vitest";

import { policySource } from "./policy-files";

describe("policySource", () => {
  test("lists every policy with slug, title and summary, by title", async () => {
    const list = await policySource.list();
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
    const policy = await policySource.read("refunds");
    expect(policy?.title).toBe("Refunds");
    expect(policy?.body).toContain("Up to $200 per refund without approval.");
  });

  test("returns undefined for a missing policy or a path-like slug", async () => {
    expect(await policySource.read("no-such-policy")).toBeUndefined();
    expect(await policySource.read("../package")).toBeUndefined();
  });
});
