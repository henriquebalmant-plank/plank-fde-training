import { beforeEach, expect, test, vi } from "vitest";

const { cookieStore } = vi.hoisted(() => ({ cookieStore: { get: vi.fn() } }));
vi.mock("next/headers", () => ({ cookies: async () => cookieStore }));

import { visitorId } from "./visitor";

const VISITOR = "0b6c2f4e-5d1a-4c8e-9f3b-7a2d6e1c4b58";

beforeEach(() => {
  cookieStore.get.mockReset();
});

test("visitorId returns the id in the visitor cookie", async () => {
  cookieStore.get.mockReturnValue({ value: VISITOR });

  expect(await visitorId()).toBe(VISITOR);
  expect(cookieStore.get).toHaveBeenCalledWith("visitor");
});

test.each([
  ["is missing", undefined],
  ["is empty", { value: "" }],
  ["isn't a UUID", { value: "someone-else" }],
])("visitorId returns undefined when the cookie %s", async (_case, cookie) => {
  cookieStore.get.mockReturnValue(cookie);

  expect(await visitorId()).toBeUndefined();
});
