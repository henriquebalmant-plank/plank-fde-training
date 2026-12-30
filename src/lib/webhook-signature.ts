import { createHmac, timingSafeEqual } from "node:crypto";

/** The value of X-Hub-Signature-256 for a body, as GitHub makes it. */
export function sign(secret: string, body: string | Uint8Array): string {
  return `sha256=${createHmac("sha256", secret).update(body).digest("hex")}`;
}

/**
 * Whether `signature` is the body's under the secret. `body` is the bytes as
 * they came. The comparison takes the same time wherever the two differ, so a
 * caller can't find the signature a character at a time.
 */
export function isSigned(
  secret: string,
  body: Uint8Array,
  signature: string | null,
): boolean {
  const expected = Buffer.from(sign(secret, body));
  const given = Buffer.from(signature ?? "");
  // timingSafeEqual throws on different lengths. The length is no secret.
  return given.length === expected.length && timingSafeEqual(given, expected);
}
