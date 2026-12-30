import { inspect } from "node:util";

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
import { ErrorResponseSchema, VoiceReplySchema } from "./types";

vi.mock("@/lib/models", () => ({ modelFor: vi.fn() }));
vi.mock("@/lib/analytics", () => ({ track: vi.fn() }));

const request = vi.hoisted(() => ({
  visitor: undefined as string | undefined,
}));
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: () => request.visitor && { value: request.visitor },
  }),
}));

const caller = (text: string) => ({ who: "caller", text });
const workbot = (text: string) => ({ who: "workbot", text });

const REPORT = caller("The label printer at dock 3 is dead.");

const triaged = {
  title: "Label printer at dock 3 is dead",
  body: "The label printer at dock 3 does not turn on.",
  team: "operations",
  priority: "high",
};

/** Makes the route use a fake model that gives these answers in order. */
function script(...answers: unknown[]) {
  const model = new MockLanguageModelV4({
    doGenerate: async () => ({
      content: [{ type: "text", text: JSON.stringify(answers.shift()) }],
      finishReason: { unified: "stop", raw: undefined },
      usage: {
        inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 },
        outputTokens: { total: 1, text: 1, reasoning: 0 },
      },
      warnings: [],
    }),
  });
  vi.mocked(modelFor).mockReturnValue(traced(model, query));
}

/** The headers of a program that may call this. */
let signedIn: Record<string, string>;
beforeAll(async () => {
  signedIn = await headersOf("agent");
});

function post(body: unknown, headers: Record<string, string> = {}) {
  return POST(
    new Request("http://localhost/api/voice", {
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

describe("POST /api/voice", () => {
  test.each([
    [
      "the visitor",
      "0b8f6f0e-6f3b-4a0e-9a53-0d1c0f6f2a11",
      "0b8f6f0e-6f3b-4a0e-9a53-0d1c0f6f2a11",
    ],
    ["anonymous without a cookie", undefined, "anonymous"],
  ])("records its model calls under %s", async (_who, visitor, caller) => {
    request.visitor = visitor;
    script({ say: "Is anyone blocked?", done: false });
    await takeTraces();
    await post({ turns: [REPORT] });
    expect(await takeTraces()).toEqual([
      { caller, name: "voice", prompt: null },
    ]);
  });

  test("answers with a question and files nothing", async () => {
    script({ say: "Is anyone blocked?", done: false });
    const response = await post({ turns: [REPORT] });

    expect(response.status).toBe(200);
    expect(VoiceReplySchema.parse(await response.json())).toEqual({
      say: "Is anyone blocked?",
      done: false,
    });
    expect(modelFor).toHaveBeenCalledExactlyOnceWith("triage");
    expect(track).not.toHaveBeenCalled();
    expect(await listRequests()).toEqual([]);
  });

  test("files the request when the model knows enough, and tracks it", async () => {
    script({ say: "", done: true }, triaged);
    const response = await post({
      turns: [REPORT, workbot("Is anyone blocked?"), caller("Three of us.")],
    });

    expect(response.status).toBe(200);
    const { say, done, request } = VoiceReplySchema.parse(
      await response.json(),
    );
    expect(done).toBe(true);
    expect(say).toContain("Operations");
    expect(say).toContain(triaged.title);
    expect(await listRequests()).toEqual([request]);
    // Ids and enum values only: nothing the caller said.
    expect(track).toHaveBeenCalledExactlyOnceWith("request_submitted", {
      requestId: request?.id,
      team: "operations",
      priority: "high",
      channel: "voice",
    });
  });

  test("throws when the model fails, without the caller's words", async () => {
    script({ say: `${REPORT.text} `.repeat(10), done: false });

    const error: unknown = await post({ turns: [REPORT] }).catch((e) => e);
    expect(error).toBeInstanceOf(Error);
    expect(inspect(error, { depth: 10 })).toContain("Voice turn failed");
    expect(inspect(error, { depth: 10 })).not.toContain(REPORT.text);
    expect(track).not.toHaveBeenCalled();
    expect(await listRequests()).toEqual([]);
  });

  test("accepts 10 turns of 2,000 characters, escaped", async () => {
    script(triaged);
    const turn = (who: string) =>
      `{"who":"${who}","text":"${"\\u00e9".repeat(2000)}"}`;
    const turns = Array.from({ length: 5 }, () => [
      turn("workbot"),
      turn("caller"),
    ]);
    const body = `{"turns":[${turns.flat().join(",")}]}`;
    const response = await post(body, {
      "Content-Length": String(body.length),
    });
    expect(response.status).toBe(200);
  });

  test.each([
    ["missing", {}],
    ["empty", { turns: [] }],
    ["over 10", { turns: Array.from({ length: 11 }, () => REPORT) }],
    ["blank", { turns: [caller("  ")] }],
    ["over 2,000 characters", { turns: [caller("x".repeat(2001))] }],
    ["from someone else", { turns: [{ who: "system", text: "Hello" }] }],
    ["ending with WorkBot's", { turns: [REPORT, workbot("Where?")] }],
  ])("rejects turns that are %s", async (_, body) => {
    const { error, fieldErrors } = await refused(await post(body), 400);
    expect(error).toBe("Invalid turns.");
    expect(fieldErrors?.turns).toHaveLength(1);
  });

  test("rejects a body that is not JSON, or not an object", async () => {
    const { error } = await refused(await post("turns=hello"), 400);
    expect(error).toBe("Body must be JSON.");

    const list = await refused(await post("[]"), 400);
    expect(list.error).not.toBe("Invalid turns.");
  });

  test("rejects a Content-Length that is not a number", async () => {
    const response = await post(
      { turns: [REPORT] },
      { "Content-Length": "abc" },
    );
    expect((await refused(response, 400)).error).toBe(
      "Invalid Content-Length.",
    );
  });

  test("rejects a body over 128 KB with 413, with or without the header", async () => {
    const body = { turns: [caller("x".repeat(129 * 1024))] };
    const length = String(JSON.stringify(body).length);

    const { error } = await refused(
      await post(body, { "Content-Length": length }),
      413,
    );
    expect(error).toMatch(/128 KB/);
    await refused(await post(body), 413);
  });
});
