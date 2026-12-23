import { expect, test } from "vitest";

import { INBOX_STATUSES } from "@/lib/inbox-model";

import { stillMoving } from "./still-moving";

const now = Date.UTC(2026, 11, 23, 10, 42);
const ago = (seconds: number) => new Date(now - seconds * 1_000);

test("is true for the statuses a run is working on or waiting in", () => {
  const moving = INBOX_STATUSES.filter((status) =>
    stillMoving([{ status, updatedAt: ago(3_600) }], now),
  );

  expect(moving).toEqual(["received", "extracted", "awaiting_review"]);
});

test("stays true just after the last document settles", () => {
  expect(stillMoving([{ status: "stored", updatedAt: ago(3) }], now)).toBe(
    true,
  );
  expect(stillMoving([{ status: "stored", updatedAt: ago(10) }], now)).toBe(
    false,
  );
});

test("is false for an empty inbox", () => {
  expect(stillMoving([], now)).toBe(false);
});
