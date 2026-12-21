import { readdirSync } from "node:fs";
import path from "node:path";

import { expect, test } from "vitest";

import { POLICY_SLUGS } from "./policy-slugs";

test("POLICY_SLUGS lists exactly the files in content/knowledge/policies", () => {
  const files = readdirSync(
    path.join(process.cwd(), "content", "knowledge", "policies"),
  );
  expect(POLICY_SLUGS.map((slug) => `${slug}.md`).sort()).toEqual(files.sort());
});
