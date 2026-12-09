import { readdirSync } from "node:fs";
import path from "node:path";

import { expect, test } from "vitest";

import { isPolicySlug } from "./policies";
import { POLICY_SLUGS } from "./policy-slugs";

// Every Markdown file in content/policies except its CLAUDE.md is a policy.
const policyFiles = readdirSync(path.join(process.cwd(), "content", "policies"))
  .filter((file) => file.endsWith(".md") && file !== "CLAUDE.md")
  .map((file) => file.slice(0, -".md".length))
  .sort();

test("every policy file is named with a valid slug", () => {
  expect(policyFiles.filter((slug) => !isPolicySlug(slug))).toEqual([]);
});

test("POLICY_SLUGS lists exactly the files in content/policies", () => {
  expect([...POLICY_SLUGS].sort()).toEqual(policyFiles);
});
