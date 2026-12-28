import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, expect, test, vi } from "vitest";

import PolicyPage from "@/app/policies/[slug]/page";
import { getPolicy, type Policy } from "@/lib/policies";

vi.mock("@/lib/policies", () => ({
  getPolicy: vi.fn(),
  listPolicies: vi.fn(),
}));

const policy: Policy = {
  path: "policies/remote-work",
  section: "policies",
  slug: "remote-work",
  title: "Remote work",
  owner: "people",
  summary: "Where you can work from.",
  updated: "2026-08-21",
  body: "## Eligibility\n\nEveryone can work remotely.",
};

const params = Promise.resolve({ slug: policy.slug });

async function render() {
  return renderToStaticMarkup(await PolicyPage({ params }));
}

beforeEach(() => {
  vi.mocked(getPolicy).mockResolvedValue(policy);
});

test("shows the date a policy was updated in words", async () => {
  const html = await render();

  expect(html).toContain('dateTime="2026-08-21"');
  expect(html).toContain("Aug 21, 2026");
});

test("shows the policy's title, owner and body", async () => {
  const html = await render();

  expect(html).toMatch(/<h1[^>]*>Remote work<\/h1>/);
  expect(html).toContain(">People<");
  expect(html).toContain("<h2>Eligibility</h2>");
});

test("answers not found for an unknown policy", async () => {
  vi.mocked(getPolicy).mockResolvedValue(undefined);

  await expect(PolicyPage({ params })).rejects.toThrow(
    "NEXT_HTTP_ERROR_FALLBACK;404",
  );
});
