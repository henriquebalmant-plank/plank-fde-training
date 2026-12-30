import { expect, test } from "vitest";

import { permits, ROLES } from "./roles";

test("each role can do what the roles before it can, and no more", () => {
  const allowed = ROLES.map((role) => [
    role,
    ROLES.filter((needed) => permits(role, needed)),
  ]);
  expect(Object.fromEntries(allowed)).toEqual({
    public: ["public"],
    viewer: ["public", "viewer"],
    agent: ["public", "viewer", "agent"],
    admin: ["public", "viewer", "agent", "admin"],
  });
});
