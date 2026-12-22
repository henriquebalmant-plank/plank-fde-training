import { describe, expect, test } from "vitest";

import { same } from "./same";

describe("same", () => {
  test.each([
    ["a string inside a longer one", "Acme Supplies", "Acme Supplies Co."],
    ["case and spaces", "INV-4471", "inv - 4471"],
    ["an equal number", 1551.35, 1551.35],
    ["null", null, null],
    ["a list in another order", ["a", "b"], ["c", "B", "a"]],
    ["a record with more fields", { max: 23 }, { min: 19.5, max: 23 }],
    [
      "records in a list",
      [{ value: "V-027" }],
      [
        { name: "Company", value: "Tern Valley" },
        { name: "Badge", value: "V-027" },
      ],
    ],
  ])("accepts %s", (_name, expected, actual) => {
    expect(same(expected, actual)).toBe(true);
  });

  test.each([
    ["a string cut short", "Acme Supplies Co.", "Acme"],
    ["another number", 1551.35, 1551.3],
    ["a number given as a string", 1551.35, "1551.35"],
    ["a string given as a number", "4471", 4471],
    ["a missing value", "Dayton", null],
    ["a missing field", 3, undefined],
    ["a value where null was expected", null, "2026-12-31"],
    ["a list without an item", ["a", "b"], ["a"]],
    ["a string where a list was expected", ["a"], "a"],
    ["a record without a field", { min: 1, max: 2 }, { min: 1 }],
    ["null where a record was expected", { min: 1 }, null],
    [
      "a record's fields spread over two items",
      [{ name: "Company", value: "V-027" }],
      [
        { name: "Company", value: "Tern Valley" },
        { name: "Badge", value: "V-027" },
      ],
    ],
  ])("rejects %s", (_name, expected, actual) => {
    expect(same(expected, actual)).toBe(false);
  });
});
