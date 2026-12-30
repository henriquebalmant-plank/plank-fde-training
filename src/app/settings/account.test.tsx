import { beforeEach, expect, test, vi } from "vitest";

import { renderPage, signInAs, signOut } from "@/lib/fixtures/signed-in";

import SettingsPage from "./page";

vi.mock("next/headers", async () => {
  const fixture = await import("@/lib/fixtures/signed-in");
  return fixture.nextHeaders;
});

beforeEach(signOut);

test("says who is signed in, with a way out", async () => {
  await signInAs("agent");
  const { html } = await renderPage(<SettingsPage />);

  expect(html).toMatch(/Signed in as.*Sam, agent.*Sign out<\/button>/);
});

test("says nothing of it to a stranger, who still sees the memories", async () => {
  const { html } = await renderPage(<SettingsPage />);

  expect(html).not.toContain("Signed in as");
  expect(html).not.toContain("Sign out");
  expect(html).toContain("Settings");
});
