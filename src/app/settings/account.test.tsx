import { beforeEach, expect, test, vi } from "vitest";

import { renderPage, signInAs, signOut } from "@/lib/fixtures/signed-in";
import { remember } from "@/lib/memory";
import { ownerOf } from "@/lib/visitor";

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

test("shows a signed-in user what the assistant remembers about them", async () => {
  const user = await signInAs("viewer");
  await remember(ownerOf(user, undefined)!, [
    { kind: "entity", text: "Works in Finance." },
  ]);
  expect((await renderPage(<SettingsPage />)).html).toContain(
    "Works in Finance.",
  );

  signOut();
  expect((await renderPage(<SettingsPage />)).html).not.toContain(
    "Works in Finance.",
  );
});
