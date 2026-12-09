import { readdirSync } from "node:fs";
import path from "node:path";

import { expect, test } from "vitest";

import { POLICY_SLUGS } from "./policy-slugs";

test("POLICY_SLUGS lists exactly the files in content/policies", () => {
  const files = readdirSync(path.join(process.cwd(), "content", "policies"))
    .filter((file) => file.endsWith(".md"))
    .map((file) => file.slice(0, -".md".length))
    .sort();
  expect([...POLICY_SLUGS].sort()).toEqual(files);
});
