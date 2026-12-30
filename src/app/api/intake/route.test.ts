import { MockLanguageModelV4 } from "ai/test";
import { beforeAll, beforeEach, describe, expect, test, vi } from "vitest";

import { track } from "@/lib/analytics";
import { query } from "@/lib/db";
import { headersOf } from "@/lib/fixtures/signed-in";
import { takeTraces } from "@/lib/fixtures/traces";
import { modelFor } from "@/lib/models";
import { listRequests } from "@/lib/requests";
import { traced } from "@/lib/tracing";

import { POST } from "./route";
import { CreatedResponseSchema, ErrorResponseSchema } from "./types";

vi.mock("@/lib/models", () => ({ modelFor: vi.fn() }));
vi.mock("@/lib/analytics", () => ({ track: vi.fn() }));

const MESSAGE = "Hi team, the label printer at dock 3 is dead. Thanks, Sam";

const triaged = {
  title: "Label printer at dock 3 is dead",
  body: "The label printer at dock 3 does not turn on.",
  team: "operations",
  priority: "high",
};

/** Makes the route use a fake model that answers with this object. */
function reply(answer: unknown = triaged) {
  const model = new MockLanguageModelV4({
    doGenerate: {
      content: [{ type: "text", text: JSON.stringify(answer) }],
      finishReason: { unified: "stop", raw: undefined },
      usage: {
        inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 },
        outputTokens: { total: 1, text: 1, reasoning: 0 },
      },
      warnings: [],
    },
  });
  vi.mocked(modelFor).mockReturnValue(traced(model, query));
  return model;
}

/** The headers of a program that may call this. */
let signedIn: Record<string, string>;
beforeAll(async () => {
  signedIn = await headersOf("agent");
});

function post(body: unknown, headers: Record<string, string> = {}) {
  return POST(
    new Request("http://localhost/api/intake", {
      method: "POST",
      headers: { "Content-Type": "application/json", ...signedIn, ...headers },
      body: typeof body === "string" ? body : JSON.stringify(body),
    }),
  );
}

/** Checks the status, and that no model ran and nothing was stored. */
async function refused(response: Response, status: number) {
  expect(response.status).toBe(status);
  expect(modelFor).not.toHaveBeenCalled();
  expect(track).not.toHaveBeenCalled();
  expect(await listRequests()).toEqual([]);
  return ErrorResponseSchema.parse(await response.json());
}

beforeEach(async () => {
  vi.mocked(modelFor).mockReset();
  vi.mocked(track).mockReset();
  await query("delete from requests");
});

describe("POST /api/intake", () => {
  test("records its model call under api", async () => {
    reply();
    await takeTraces();
    await post({ message: MESSAGE });
    expect(await takeTraces()).toEqual([
      { caller: "api", name: "intake", prompt: null },
    ]);
  });

  test("creates a request with the small model and tracks it", async () => {
    reply();
    const response = await post({ message: MESSAGE });

    expect(response.status).toBe(201);
    const { request } = CreatedResponseSchema.parse(await response.json());
    expect(request).toMatchObject({
      title: triaged.title,
      details: triaged.body,
      team: "operations",
      priority: "high",
      status: "open",
    });
    expect(await listRequests()).toEqual([request]);
    expect(modelFor).toHaveBeenCalledExactlyOnceWith("triage");
    // Ids and enum values only: nothing the person wrote.
    expect(track).toHaveBeenCalledExactlyOnceWith("request_submitted", {
      requestId: request.id,
      team: "operations",
      priority: "high",
      channel: "api",
    });
  });

  test("throws when the model writes an invalid request", async () => {
    reply({ ...triaged, title: "x".repeat(121) });

    await expect(post({ message: MESSAGE })).rejects.toThrow(/title/);
    expect(track).not.toHaveBeenCalled();
    expect(await listRequests()).toEqual([]);
  });

  test("accepts 10 and 10,000 characters, escaped", async () => {
    reply();
    expect((await post({ message: "x".repeat(10) })).status).toBe(201);

    const escaped = `{"message":"${"\\u00e9".repeat(10_000)}"}`;
    const response = await post(escaped, {
      "Content-Length": String(escaped.length),
    });
    expect(response.status).toBe(201);
  });

  test.each([
    ["under 10 characters once trimmed", { message: "  too short  " }],
    ["over 10,000 characters", { message: "x".repeat(10_001) }],
    ["missing", {}],
  ])("rejects a message that is %s", async (_, body) => {
    const { error, fieldErrors } = await refused(await post(body), 400);
    expect(error).toBe("Invalid message.");
    expect(fieldErrors?.message).toHaveLength(1);
  });

  test("rejects a body that is not JSON, or not an object", async () => {
    const { error } = await refused(await post("message=hello"), 400);
    expect(error).toBe("Body must be JSON.");

    const list = await refused(await post("[]"), 400);
    expect(list.error).not.toBe("Invalid message.");
  });

  test("rejects a Content-Length that is not a number", async () => {
    const response = await post(
      { message: MESSAGE },
      { "Content-Length": "abc" },
    );
    expect((await refused(response, 400)).error).toBe(
      "Invalid Content-Length.",
    );
  });

  test("rejects a body over 64 KB with 413, with or without the header", async () => {
    const body = { message: "x".repeat(65 * 1024) };
    const length = String(JSON.stringify(body).length);

    const { error } = await refused(
      await post(body, { "Content-Length": length }),
      413,
    );
    expect(error).toMatch(/64 KB/);
    await refused(await post(body), 413);
  });
});
