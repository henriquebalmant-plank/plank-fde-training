import { NextRequest } from "next/server";
import { expect, test, vi } from "vitest";

import { POST } from "./route";

vi.mock("@/lib/config", async (importOriginal) => {
  const { config } = await importOriginal<typeof import("@/lib/config")>();
  return {
    config: {
      ...config,
      inngest: {
        ...config.inngest,
        signingKey: "signkey-test-0123456789abcdef",
      },
    },
  };
});

/**
 * Asks to run a step. The body matters: without one the SDK answers 401 even
 * with no signing key.
 */
function runStep(headers: Record<string, string> = {}) {
  return POST(
    new NextRequest(
      "http://localhost:3000/api/inngest?fnId=workbot-reminders&stepId=step",
      {
        method: "POST",
        headers: { "content-type": "application/json", ...headers },
        body: "{}",
      },
    ),
    { params: Promise.resolve({}) },
  );
}

test("refuses an unsigned call when a signing key is set", async () => {
  const response = await runStep();
  expect(response.status).toBe(401);
});

test("refuses a call with a wrong signature", async () => {
  // A current timestamp, so the call isn't refused for being too old.
  const now = Math.floor(Date.now() / 1000);
  const response = await runStep({
    "x-inngest-signature": `t=${now}&s=${"0".repeat(64)}`,
  });
  expect(response.status).toBe(401);
});
