// Decides whether an extracted value matches the expected one, for
// `pnpm extract:eval`.

const plain = (text: string) => text.toLowerCase().replace(/\s+/g, "");

/**
 * Whether `actual` has everything `expected` asks for. A string only has to
 * contain the expected one, ignoring case and spaces; a list needs every
 * expected item, in any order; a record needs every expected field. Anything
 * else, numbers included, must be equal.
 */
export function same(expected: unknown, actual: unknown): boolean {
  if (typeof expected === "string") {
    return (
      typeof actual === "string" && plain(actual).includes(plain(expected))
    );
  }
  if (Array.isArray(expected)) {
    return (
      Array.isArray(actual) &&
      expected.every((item) => actual.some((other) => same(item, other)))
    );
  }
  if (typeof expected === "object" && expected !== null) {
    if (typeof actual !== "object" || actual === null) return false;
    const record = actual as Record<string, unknown>;
    return Object.entries(expected).every(([field, value]) =>
      same(value, record[field]),
    );
  }
  return expected === actual;
}
