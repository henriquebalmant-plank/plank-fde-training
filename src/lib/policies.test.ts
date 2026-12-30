import { readFile } from "node:fs/promises";

import { afterEach, describe, expect, test, vi } from "vitest";

import { getPolicy, listPolicies } from "@/lib/policies";
import { POLICY_SLUGS } from "@/lib/policy-slugs";
import { TEAMS } from "@/lib/teams";

// Wrap readFile in a spy that still reads real files, so tests can check
// whether the filesystem was touched.
vi.mock("node:fs/promises", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:fs/promises")>();
  return { ...actual, readFile: vi.fn(actual.readFile) };
});

// Outside Next.js, "use cache" is an inert string and cacheLife() throws.
vi.mock("next/cache", () => ({ cacheLife: vi.fn() }));

afterEach(() => {
  vi.mocked(readFile).mockClear();
});

describe("getPolicy", () => {
  test.each([
    "../package",
    "../../etc/passwd",
    "expenses/../travel",
    "Expenses",
    "expenses.md",
    "-expenses",
    "remote--work",
    "",
  ])("rejects %j without reading any file", async (slug) => {
    await expect(getPolicy(slug)).resolves.toBeUndefined();
    expect(readFile).not.toHaveBeenCalled();
  });

  test("reads a real policy", async () => {
    const policy = await getPolicy("expenses");

    expect(policy).toMatchObject({
      slug: "expenses",
      title: "Expenses",
      owner: "finance",
      updated: "2026-10-14",
    });
    expect(policy?.summary).toMatch(/\.$/);
    expect(policy?.body).toContain("## What you can claim");
    expect(policy?.body).not.toContain("---");
  });

  test("returns undefined for a valid slug with no file", async () => {
    await expect(getPolicy("no-such-policy")).resolves.toBeUndefined();
  });
});

describe("listPolicies", () => {
  test("returns every policy without its body, sorted by title", async () => {
    const policies = await listPolicies();

    expect(policies.map((policy) => policy.slug).sort()).toEqual(
      [...POLICY_SLUGS.knowledge].sort(),
    );
    for (const policy of policies) {
      expect(TEAMS).toContain(policy.owner);
      expect(policy.summary).toMatch(/\.$/);
      expect(policy).not.toHaveProperty("body");
    }
    const titles = policies.map((policy) => policy.title);
    expect(titles).toEqual([...titles].sort((a, b) => a.localeCompare(b)));
  });
});
