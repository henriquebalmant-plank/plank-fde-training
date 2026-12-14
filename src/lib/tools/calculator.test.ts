import { describe, expect, test } from "vitest";
import { MAX_DEPTH, MAX_LENGTH, calculator, evaluate } from "./calculator";

describe("evaluate", () => {
  test.each([
    ["2 + 3 * 4", 14],
    ["(2 + 3) * 4", 20],
    ["10 - 4 - 3", 3],
    ["100 / 10 / 5", 2],
    ["2 ^ 3 ^ 2", 512],
    ["(2 ^ 3) ^ 2", 64],
    ["-2 ^ 2", -4],
    ["(-2) ^ 2", 4],
    ["2 ^ -1", 0.5],
    ["--3", 3],
    ["7 % 3", 1],
    ["-7 % 3", -1],
    ["2 + 10 % 4 * 3", 8],
    ["1.5 * .5", 0.75],
    ["((1 + 2) * (3 + 4))", 21],
    ["  42  ", 42],
  ])("%s = %d", (expression, expected) => {
    expect(evaluate(expression)).toBe(expected);
  });

  test.each([
    ["2 + x", /Can't read "x" at position 5/],
    ["3 $ 4", /Can't read "\$"/],
    ["(1 + 2", /Unbalanced parentheses: expected "\)"/],
    ["1 + 2)", /Unbalanced parentheses: unexpected "\)" at position 6/],
    ["2 3", /Unexpected "3" at position 3/],
    ["1 +", /Expected a number or "\(" but found the end/],
    ["", /Expected a number or "\(" but found the end/],
    ["* 2", /Expected a number or "\(" but found "\*"/],
    ["1 / 0", /not a finite number \(Infinity\)/],
    ["0 / 0", /not a finite number \(NaN\)/],
    ["10 ^ 400", /not a finite number/],
    ["1 / (1 / 0)", /not a finite number \(Infinity\)/],
    ["1 / (10 ^ 400)", /not a finite number/],
    ["1 / " + "9".repeat(400), /not a finite number/],
  ])("rejects %j", (expression, message) => {
    expect(() => evaluate(expression)).toThrow(message);
  });
});

describe("limits", () => {
  test("rejects an expression longer than MAX_LENGTH", () => {
    expect(() => evaluate("1+".repeat(MAX_LENGTH) + "1")).toThrow(
      /longer than 500 characters/,
    );
  });

  test("rejects nesting deeper than MAX_DEPTH", () => {
    const deep = "(".repeat(MAX_DEPTH + 1) + "1" + ")".repeat(MAX_DEPTH + 1);
    expect(() => evaluate(deep)).toThrow(/deeper than 100 levels/);
    expect(() => evaluate("-".repeat(MAX_DEPTH + 1) + "1")).toThrow(
      /deeper than 100 levels/,
    );
    const ok = "(".repeat(MAX_DEPTH) + "1" + ")".repeat(MAX_DEPTH);
    expect(evaluate(ok)).toBe(1);
  });
});

describe("calculator tool", () => {
  test("returns the result as text", async () => {
    await expect(calculator.run({ expression: "2 + 3 * 4" })).resolves.toBe(
      "14",
    );
  });

  test("throws on a bad expression", async () => {
    await expect(calculator.run({ expression: "1 / 0" })).rejects.toThrow(
      /finite/,
    );
  });

  test("its description says to call it for any calculation", () => {
    expect(calculator.description).toMatch(/any calculation/);
    expect(calculator.description).toMatch(/Example/);
  });
});
