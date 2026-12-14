import path from "node:path";
import { describe, expect, test } from "vitest";

import { fsPolicySource } from "./policy-files";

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
