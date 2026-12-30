import { beforeAll, beforeEach, describe, expect, test, vi } from "vitest";

import { GET, POST } from "./route";
import {
  CreatedResponseSchema,
  ErrorResponseSchema,
  ListResponseSchema,
} from "./types";
import { query } from "@/lib/db";
import { headersOf } from "@/lib/fixtures/signed-in";

// connection() throws outside a Next.js request scope. These tests call the
// handlers directly, so let it resolve at once.
vi.mock("next/server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/server")>()),
  connection: async () => {},
}));

const url = "http://localhost/api/requests";

const valid = {
  title: "New laptop",
  details: "My laptop no longer charges.",
  team: "operations",
  priority: "high",
};

/** The headers of a program that may call this. */
let signedIn: Record<string, string>;
beforeAll(async () => {
  signedIn = await headersOf("agent");
});

function post(body: string, headers: Record<string, string> = {}) {
  return POST(
    new Request(url, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...signedIn, ...headers },
      body,
    }),
  );
}

async function list() {
  const response = await GET(new Request(url, { headers: signedIn }));
  expect(response.status).toBe(200);
  return ListResponseSchema.parse(await response.json()).requests;
}

beforeEach(async () => {
  // Start every test with an empty table.
  await query("delete from requests");
});

describe("GET /api/requests", () => {
  test("returns an empty list, never cached", async () => {
    const response = await GET(new Request(url, { headers: signedIn }));

    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(ListResponseSchema.parse(await response.json())).toEqual({
      requests: [],
    });
  });
});

describe("POST /api/requests", () => {
  test("creates a request that GET then lists newest first", async () => {
    await post(JSON.stringify({ ...valid, title: "First" }));
    const response = await post(JSON.stringify({ ...valid, title: "Second" }));

    expect(response.status).toBe(201);
    const { request } = CreatedResponseSchema.parse(await response.json());
    expect(request).toMatchObject({
      ...valid,
      title: "Second",
      status: "open",
    });

    const requests = await list();
    expect(requests.map((r) => r.title)).toEqual(["Second", "First"]);
    expect(requests[0]).toEqual(request);
  });

  test("trims the title and details", async () => {
    const response = await post(
      JSON.stringify({
        ...valid,
        title: "  New laptop  ",
        details: "\n My laptop no longer charges. \t",
      }),
    );

    expect(response.status).toBe(201);
    const { request } = CreatedResponseSchema.parse(await response.json());
    expect(request.title).toBe("New laptop");
    expect(request.details).toBe("My laptop no longer charges.");
  });

  test("rejects a missing title and an unknown team with field errors", async () => {
    const response = await post(
      JSON.stringify({ details: valid.details, team: "legal" }),
    );

    expect(response.status).toBe(400);
    const body = ErrorResponseSchema.parse(await response.json());
    expect(body.error).toBe("Invalid request.");
    expect(Object.keys(body.fieldErrors ?? {}).sort()).toEqual([
      "team",
      "title",
    ]);
    expect(body.fieldErrors?.team).toEqual(["Choose a team."]);
    expect(body).not.toHaveProperty("issues");
    expect(await list()).toEqual([]);
  });

  test("rejects a body that is not JSON", async () => {
    const response = await post("title=New laptop");

    expect(response.status).toBe(400);
    expect(ErrorResponseSchema.parse(await response.json())).toEqual({
      error: "Body must be JSON.",
    });
  });

  test("explains a JSON body that is not an object", async () => {
    const response = await post("[]");

    expect(response.status).toBe(400);
    const body = ErrorResponseSchema.parse(await response.json());
    expect(body.error).not.toBe("Invalid request.");
    expect(body.error.length).toBeGreaterThan(0);
  });

  test("rejects a Content-Length that is not a number", async () => {
    const response = await post(JSON.stringify(valid), {
      "Content-Length": "abc",
    });

    expect(response.status).toBe(400);
    expect(ErrorResponseSchema.parse(await response.json()).error).toBe(
      "Invalid Content-Length.",
    );
    expect(await list()).toEqual([]);
  });

  test("stops reading a body that passes 10 KB without a Content-Length", async () => {
    let pulled = 0;
    const chunk = new TextEncoder().encode("x".repeat(4096));
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        pulled += 1;
        controller.enqueue(chunk);
      },
    });

    const response = await POST(
      // Node needs duplex: "half" to send a streamed body; the DOM types
      // in TypeScript do not know the option yet.
      new Request(url, {
        method: "POST",
        headers: signedIn,
        body: stream,
        duplex: "half",
      } as RequestInit & { duplex: "half" }),
    );

    expect(response.status).toBe(413);
    expect(pulled).toBeLessThan(10);
  });

  test("rejects an empty Content-Length", async () => {
    const response = await post(JSON.stringify(valid), {
      "Content-Length": "",
    });

    expect(response.status).toBe(400);
  });

  test("rejects a body over 10 KB with 413", async () => {
    const body = JSON.stringify({ ...valid, details: "x".repeat(11 * 1024) });
    const response = await post(body, {
      "Content-Length": String(body.length),
    });

    expect(response.status).toBe(413);
    expect(ErrorResponseSchema.parse(await response.json()).error).toMatch(
      /10 KB/,
    );
    expect(await list()).toEqual([]);
  });
});
