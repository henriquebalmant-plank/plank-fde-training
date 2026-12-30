import { beforeEach, expect, test, vi } from "vitest";

import Home from "@/app/page";
import { renderPage, signInAs, signOut } from "@/lib/fixtures/signed-in";

vi.mock("next/headers", async () => {
  const fixture = await import("@/lib/fixtures/signed-in");
  return fixture.nextHeaders;
});

beforeEach(signOut);

test("links to chat, settings and the health check, and no page that needs a role", async () => {
  const { html } = await renderPage(<Home />);

  expect(html).toContain('href="/chat"');
  expect(html).toContain('href="/settings"');
  expect(html).toContain('href="/api/health"');
  expect(html).not.toContain('href="/voice"');
  expect(html).not.toContain('href="/dashboards"');
});

test("links to dashboards for a viewer, and to voice for an agent too", async () => {
  await signInAs("viewer");
  const viewer = (await renderPage(<Home />)).html;
  expect(viewer).toContain('href="/dashboards"');
  expect(viewer).not.toContain('href="/voice"');

  await signInAs("agent");
  expect((await renderPage(<Home />)).html).toContain('href="/voice"');
});
