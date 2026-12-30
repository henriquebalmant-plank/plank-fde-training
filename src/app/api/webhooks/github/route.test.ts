import { beforeEach, describe, expect, test, vi } from "vitest";

import { sign } from "@/lib/webhook-signature";

import { POST } from "./route";
import { ErrorResponseSchema } from "./types";

const SECRET = "a-secret";
const { github } = vi.hoisted(() => ({
  github: { current: {} as { repo?: string; webhookSecret?: string } },
}));
vi.mock("@/lib/config", async (importOriginal) => {
  const { config } = await importOriginal<typeof import("@/lib/config")>();
  return {
    config: {
      ...config,
      get github() {
        return github.current;
      },
    },
  };
});

const event = {
  action: "edited",
  repository: { full_name: "acme/desk" },
  issue: {
    number: 1,
    title: "Light out in bay 4",
    body: null,
    state: "open",
    assignees: [{ login: "sam" }],
    labels: [{ name: "facilities" }],
    updated_at: "2026-12-01T09:01:00Z",
  },
};

/** Sends a delivery as GitHub does, signed unless `headers` say otherwise. */
function deliver(body: unknown, headers: Record<string, string> = {}) {
  const text = typeof body === "string" ? body : JSON.stringify(body);
  return POST(
    new Request("http://localhost/api/webhooks/github", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-GitHub-Event": "issues",
        "X-Hub-Signature-256": sign(SECRET, text),
        ...headers,
      },
      body: text,
    }),
  );
}

const errorOf = async (response: Response) =>
  ErrorResponseSchema.parse(await response.json());

beforeEach(() => {
  github.current = { repo: "acme/desk", webhookSecret: SECRET };
});

describe("answers 401", () => {
  test("to a signature under another secret", async () => {
    const response = await deliver(event, {
      "X-Hub-Signature-256": sign("another", JSON.stringify(event)),
    });

    expect(response.status).toBe(401);
    expect(await errorOf(response)).toEqual({ error: "Invalid signature." });
  });

  test("to a body that isn't the signed one, even when it isn't JSON", async () => {
    const response = await deliver("not json", {
      "X-Hub-Signature-256": sign(SECRET, JSON.stringify(event)),
    });

    expect(response.status).toBe(401);
  });

  test("to another event with a bad signature", async () => {
    const response = await deliver(event, {
      "X-GitHub-Event": "ping",
      "X-Hub-Signature-256": "",
    });

    expect(response.status).toBe(401);
  });

  test("to every call without a secret", async () => {
    github.current = { repo: "acme/desk" };

    // An empty secret signs too, so the route must not fall back to one.
    const response = await deliver(event, {
      "X-Hub-Signature-256": sign("", JSON.stringify(event)),
    });

    expect(response.status).toBe(401);
  });
});

describe("answers 204 and does nothing", () => {
  test("to another event", async () => {
    const response = await deliver(
      { zen: "Keep it logically awesome." },
      {
        "X-GitHub-Event": "ping",
      },
    );

    expect(response.status).toBe(204);
  });

  test("to another repository", async () => {
    const response = await deliver({
      ...event,
      repository: { full_name: "acme/other" },
    });

    expect(response.status).toBe(204);
  });

  test("when no repository is configured", async () => {
    github.current = { webhookSecret: SECRET };

    expect((await deliver(event)).status).toBe(204);
  });
});

describe("answers 400", () => {
  test("to a body that isn't JSON", async () => {
    const response = await deliver("not json");

    expect(response.status).toBe(400);
    expect(await errorOf(response)).toEqual({ error: "Body must be JSON." });
  });

  test("to a body that isn't an object", async () => {
    const response = await deliver("[]");

    expect(response.status).toBe(400);
    expect((await errorOf(response)).error).toMatch(/expected object/i);
  });

  test("to a body without an issue", async () => {
    const response = await deliver({ ...event, issue: undefined });

    expect(response.status).toBe(400);
    expect((await errorOf(response)).fieldErrors).toHaveProperty("issue");
  });

  test("to an issue whose time isn't one", async () => {
    const response = await deliver({
      ...event,
      issue: { ...event.issue, updated_at: "yesterday" },
    });

    expect(response.status).toBe(400);
  });
});

test("answers 413 to a body over 1 MB", async () => {
  const response = await deliver("x".repeat(1024 * 1024 + 1));

  expect(response.status).toBe(413);
});
