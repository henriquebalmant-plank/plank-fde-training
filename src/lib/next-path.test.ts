import { expect, test } from "vitest";

import { safeNext, signInPath } from "./next-path";

test.each([
  ["/admin/tickets", "/admin/tickets"],
  ["/requests?team=it#top", "/requests?team=it#top"],
  ["requests", "/requests"],
  ["/a/../admin", "/admin"],
])("keeps %j on the site", (next, expected) => {
  expect(safeNext(next)).toBe(expected);
});

test.each([
  undefined,
  null,
  "",
  "https://attacker.example",
  "//attacker.example",
  "/\\attacker.example",
  "\\\\attacker.example",
  "/\t/attacker.example",
  " //attacker.example",
  "/.//attacker.example",
  "/a/..//attacker.example",
  "javascript:alert(1)",
  "data:text/html,hi",
  "http://[",
  // Signing in would only lead back to the form.
  "/sign-in",
  "/sign-in?next=/admin",
])("sends %j home", (next) => {
  const path = safeNext(next);
  expect(path).toBe("/");
});

test("names the page to come back to, unless it is home", () => {
  expect(signInPath("/requests?team=it")).toBe(
    "/sign-in?next=%2Frequests%3Fteam%3Dit",
  );
  expect(signInPath("//attacker.example")).toBe("/sign-in");
  expect(signInPath(null)).toBe("/sign-in");
});
