import { readdirSync } from "node:fs";
import path from "node:path";

import { expect, test } from "vitest";

import { POLICY_SLUGS } from "./policy-slugs";

test.each(Object.keys(POLICY_SLUGS))("lists every policy in %s", (folder) => {
  const files = readdirSync(
    path.join(process.cwd(), "content", folder, "policies"),
  );
  expect(POLICY_SLUGS[folder].map((slug) => `${slug}.md`).sort()).toEqual(
    files.sort(),
  );
});
