import { readFile } from "node:fs/promises";

import { afterEach, describe, expect, test, vi } from "vitest";

import {
  getPolicy,
  listPolicies,
  parsePolicy,
  PolicyFrontMatterSchema,
  searchPolicies,
} from "@/lib/policies";
import { POLICY_SLUGS } from "@/lib/policy-slugs";
import { TEAMS } from "@/lib/request-model";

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

  test("parses a real policy", async () => {
    const policy = await getPolicy("expenses");

    expect(policy).toMatchObject({
      slug: "expenses",
      title: "Expenses",
      team: "finance",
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
  test("returns every policy with valid front matter, sorted by title", async () => {
    const policies = await listPolicies();

    expect(policies.map((policy) => policy.slug).sort()).toEqual(
      [...POLICY_SLUGS].sort(),
    );
    for (const policy of policies) {
      expect({
        slug: policy.slug,
        ...PolicyFrontMatterSchema.parse(policy),
      }).toEqual(policy);
      expect(TEAMS).toContain(policy.team);
    }
    const titles = policies.map((policy) => policy.title);
    expect(titles).toEqual([...titles].sort((a, b) => a.localeCompare(b)));
  });
});

describe("searchPolicies", () => {
  test("searches the app's policies", async () => {
    const [first] = await searchPolicies(
      "Can a support agent approve a $250 refund alone?",
    );
    expect(first).toMatchObject({ slug: "refunds", title: "Refunds" });
  });
});

describe("parsePolicy", () => {
  test("reports invalid front matter with the file and each field", () => {
    const source = [
      "---",
      "title: Snacks",
      "team: kitchen",
      "updated: last week",
      "---",
      "",
      "Body.",
    ].join("\n");

    expect(() => parsePolicy("snacks", source)).toThrow(
      /Invalid front matter in content\/policies\/snacks\.md: .*team: .*summary: .*updated: Use a YYYY-MM-DD date\./,
    );
  });

  test("refuses JavaScript front matter instead of running it", () => {
    const source = '---js\n{ title: "x" }\n---\nBody';
    expect(() => parsePolicy("evil", source)).toThrow(/only YAML/);
  });
});
