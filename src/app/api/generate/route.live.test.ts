import { applySpecPatch, type JsonPatch, type Spec } from "@json-render/core";
import { expect, test } from "vitest";

import { completePage } from "@/lib/page-end";
import { createRequest } from "@/lib/requests";

import { POST } from "./route";

// Calls the real Anthropic API with claude-haiku-5-5 (vitest.live.config.ts
// sets CHAT_MODEL, and an in-memory database): about $0.02 a run.
test("claude-haiku-5-5 streams a dashboard of the real requests", async () => {
  if (!process.env.ANTHROPIC_API_KEY) {
    throw new Error(
      "Add ANTHROPIC_API_KEY to .env.local to run pnpm test:live",
    );
  }
  const title = "Replace the badge reader in Lisbon";
  const created = await createRequest({
    title,
    details: "It rejects every second card.",
    team: "operations",
    priority: "high",
  });
  expect(created.success).toBe(true);

  const response = await POST(
    new Request("http://localhost/api/generate", {
      method: "POST",
      body: JSON.stringify({
        prompt:
          "An operations dashboard: requests by team, and the latest requests.",
      }),
    }),
  );
  expect(response.status).toBe(200);

  const text = await response.text();
  console.log(text);
  // Every line must parse: a code fence or a comment would fail here.
  const patches = text
    .split("\n")
    .filter((line) => line.trim())
    .map((line) => JSON.parse(line) as JsonPatch);
  expect(patches[0]).toMatchObject({ op: "add", path: "/root" });

  const spec: Spec = { root: "", elements: {} };
  for (const patch of patches) applySpecPatch(spec, patch);
  expect(spec.elements[spec.root]).toBeDefined();
  expect(completePage(spec)).not.toBeNull();
  const types = Object.values(spec.elements).map((element) => element.type);
  expect(types.some((type) => /^(Table|.+Chart)$/.test(type))).toBe(true);
  expect(JSON.stringify(spec)).toContain(title);
});
