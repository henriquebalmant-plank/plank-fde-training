import { MockLanguageModelV4 } from "ai/test";
import { beforeEach, describe, expect, test } from "vitest";

import { query } from "@/lib/db";
import { intake, type Triage } from "@/lib/intake";
import { listRequests } from "@/lib/requests";

const MESSAGE = "Hi team, the label printer at dock 3 is dead. Thanks, Sam";

const triaged: Triage = {
  title: "Label printer at dock 3 is dead",
  body: "The label printer at dock 3 does not turn on.",
  team: "operations",
  priority: "high",
};

/** A model that answers with this text, or this object as JSON. */
const answering = (answer: unknown) =>
  new MockLanguageModelV4({
    doGenerate: {
      content: [
        {
          type: "text",
          text: typeof answer === "string" ? answer : JSON.stringify(answer),
        },
      ],
      finishReason: { unified: "stop", raw: undefined },
      usage: {
        inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 },
        outputTokens: { total: 1, text: 1, reasoning: 0 },
      },
      warnings: [],
    },
  });

beforeEach(async () => {
  await query("delete from requests");
});

describe("intake", () => {
  test("stores the triaged message as an open request", async () => {
    const request = await intake(MESSAGE, answering(triaged));

    const { body, ...rest } = triaged;
    expect(request).toMatchObject({ ...rest, details: body, status: "open" });
    expect(await listRequests()).toEqual([request]);
  });

  test.each([
    ["a title over 120 characters", { title: "x".repeat(121) }, /title/],
    ["a body over 2,000 characters", { body: "x".repeat(2001) }, /details/],
    ["an empty title", { title: " " }, /title/],
  ])("throws on %s and stores nothing", async (_, change, message) => {
    await expect(
      intake(MESSAGE, answering({ ...triaged, ...change })),
    ).rejects.toThrow(message);
    expect(await listRequests()).toEqual([]);
  });
});
