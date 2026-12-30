import { expect, test } from "vitest";

import { isSigned, sign } from "./webhook-signature";

// The example in GitHub's documentation, "Validating webhook deliveries".
const SECRET = "It's a Secret to Everybody";
const BODY = Buffer.from("Hello, World!");
const SIGNATURE =
  "sha256=757107ea0eb2509fc211221cce984b8a37570b6d7586c22c46f4379c8b043e17";

test("makes the signature in GitHub's documentation", () => {
  expect(sign(SECRET, BODY)).toBe(SIGNATURE);
});

test("accepts the right signature", () => {
  expect(isSigned(SECRET, BODY, SIGNATURE)).toBe(true);
});

test.each([
  ["no signature", null],
  ["an empty one", ""],
  ["one without its prefix", SIGNATURE.slice("sha256=".length)],
  ["one with its last digit changed", SIGNATURE.replace(/7$/, "8")],
  ["as many characters in more bytes", SIGNATURE.replace(/7$/, "é")],
])("refuses %s", (_, signature) => {
  expect(isSigned(SECRET, BODY, signature)).toBe(false);
});

test("refuses another secret and another body", () => {
  expect(isSigned("another", BODY, SIGNATURE)).toBe(false);
  expect(isSigned(SECRET, Buffer.from("Hello, World"), SIGNATURE)).toBe(false);
});
