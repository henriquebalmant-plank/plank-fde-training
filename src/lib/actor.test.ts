import { expect, test } from "vitest";

import { asOperator, currentActor, withActor } from "./actor";

test("is the public when nobody set an actor", () => {
  expect(currentActor()).toEqual({ role: "public" });
});

test("keeps the actor across promises, and drops it after", async () => {
  const actor = { role: "agent", user: "u1" } as const;
  const seen = await withActor(actor, async () => {
    await new Promise((resolve) => setTimeout(resolve, 1));
    return currentActor();
  });
  expect(seen).toEqual(actor);
  expect(currentActor()).toEqual({ role: "public" });
});

test("keeps two requests at the same time apart", async () => {
  const roleOf = (role: "viewer" | "admin") =>
    withActor({ role }, async () => {
      await new Promise((resolve) => setTimeout(resolve, 1));
      return currentActor().role;
    });
  expect(await Promise.all([roleOf("viewer"), roleOf("admin")])).toEqual([
    "viewer",
    "admin",
  ]);
});

test("replaces the outer actor whole, its user included", () => {
  const inner = withActor({ role: "agent", user: "u1" }, () =>
    withActor({ role: "viewer" }, currentActor),
  );
  expect(inner).toEqual({ role: "viewer" });
});

test("an operator is an admin without a user", () => {
  expect(asOperator(currentActor)).toEqual({ role: "admin" });
});
