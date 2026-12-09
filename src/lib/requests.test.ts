import { beforeEach, describe, expect, test } from "vitest";

import { query } from "@/lib/db";
import { WorkRequestSchema, type WorkRequest } from "@/lib/request-model";
import {
  createRequest,
  getRequest,
  listRequests,
  requestExists,
  updateRequestStatus,
} from "@/lib/requests";

const valid = {
  title: "New laptop",
  details: "My laptop no longer charges.",
  team: "operations",
  priority: "high",
};

beforeEach(async () => {
  // Start every test with an empty table (DATABASE_URL=memory:// in vitest).
  await query("delete from requests");
});

describe("createRequest", () => {
  test("trims the title and details", async () => {
    const result = await createRequest({
      ...valid,
      title: "  New laptop  ",
      details: "\n My laptop no longer charges. \t",
    });

    expect(result.success).toBe(true);
    if (!result.success) return;
    expect(result.request.title).toBe("New laptop");
    expect(result.request.details).toBe("My laptop no longer charges.");
  });

  test("adds an id, a creation time and status open", async () => {
    const result = await createRequest(valid);

    expect(result.success).toBe(true);
    if (!result.success) return;
    expect(WorkRequestSchema.parse(result.request)).toEqual(result.request);
    expect(result.request.status).toBe("open");
  });

  test("defaults the priority to medium when it is left out", async () => {
    const result = await createRequest({ ...valid, priority: undefined });

    expect(result.success).toBe(true);
    if (!result.success) return;
    expect(result.request.priority).toBe("medium");
  });

  test("rejects a title or details that is empty after trimming", async () => {
    const result = await createRequest({ ...valid, title: "   ", details: "" });

    expect(result.success).toBe(false);
    if (result.success) return;
    const fields = result.error.issues.map((issue) => issue.path[0]);
    expect(fields).toEqual(["title", "details"]);
  });

  test("rejects an unknown team or priority", async () => {
    const result = await createRequest({
      ...valid,
      team: "legal",
      priority: "whenever",
    });

    expect(result.success).toBe(false);
    if (result.success) return;
    const fields = result.error.issues.map((issue) => issue.path[0]);
    expect(fields).toEqual(["team", "priority"]);
  });

  test("stores nothing when the input is invalid", async () => {
    await createRequest({ ...valid, title: "" });

    expect(await listRequests()).toEqual([]);
  });
});

describe("listRequests", () => {
  test("returns requests newest first", async () => {
    await createRequest({ ...valid, title: "First" });
    await createRequest({ ...valid, title: "Second" });

    const titles = (await listRequests()).map((request) => request.title);
    expect(titles).toEqual(["Second", "First"]);
  });

  test("returns a copy, so callers cannot change the store", async () => {
    await createRequest(valid);

    (await listRequests()).pop();
    expect(await listRequests()).toHaveLength(1);
  });

  describe("with a filter", () => {
    // createRequest always stores status open, so seed the table directly.
    async function seed(
      requests: Pick<WorkRequest, "title" | "team" | "status">[],
    ) {
      for (const [i, { title, team, status }] of requests.entries()) {
        await query(
          `insert into requests (title, details, team, priority, status, created_at)
           values ($1, 'Details.', $2, 'medium', $3, $4)`,
          [title, team, status, new Date(Date.UTC(2026, 11, 8 - i))],
        );
      }
    }

    beforeEach(async () => {
      await seed([
        { title: "Newest", team: "engineering", status: "open" },
        { title: "Middle", team: "design", status: "done" },
        { title: "Oldest", team: "engineering", status: "done" },
      ]);
    });

    async function titles(filter: Parameters<typeof listRequests>[0]) {
      return (await listRequests(filter)).map((request) => request.title);
    }

    test("an empty filter returns every request", async () => {
      expect(await titles({})).toEqual(["Newest", "Middle", "Oldest"]);
    });

    test("filters by team, keeping newest first", async () => {
      expect(await titles({ team: "engineering" })).toEqual([
        "Newest",
        "Oldest",
      ]);
    });

    test("filters by status", async () => {
      expect(await titles({ status: "done" })).toEqual(["Middle", "Oldest"]);
    });

    test("combines team and status", async () => {
      expect(await titles({ team: "engineering", status: "done" })).toEqual([
        "Oldest",
      ]);
    });

    test("returns nothing when no request matches", async () => {
      expect(await titles({ team: "finance" })).toEqual([]);
    });
  });
});

describe("getRequest", () => {
  test("returns the request with that id", async () => {
    await createRequest({ ...valid, title: "Other" });
    const created = await createRequest(valid);
    if (!created.success) throw new Error("createRequest failed");

    expect(await getRequest(created.request.id)).toEqual(created.request);
  });

  test("returns undefined for an unknown id", async () => {
    await createRequest(valid);

    expect(await getRequest("no-such-id")).toBeUndefined();
    expect(await getRequest(crypto.randomUUID())).toBeUndefined();
  });
});

describe("requestExists", () => {
  test("is true for a stored request and false otherwise", async () => {
    const created = await createRequest(valid);
    if (!created.success) throw new Error("createRequest failed");

    expect(await requestExists(created.request.id)).toBe(true);
    expect(await requestExists(crypto.randomUUID())).toBe(false);
    expect(await requestExists("not-a-uuid")).toBe(false);
  });
});

describe("updateRequestStatus", () => {
  test("sets a valid status on the stored request", async () => {
    const created = await createRequest(valid);
    if (!created.success) throw new Error("setup failed");

    const result = await updateRequestStatus(created.request.id, "done");

    expect(result).toEqual({
      success: true,
      request: { ...created.request, status: "done" },
    });
    const [stored] = await listRequests();
    expect(stored.status).toBe("done");
  });

  test("rejects a status that is not in the schema and changes nothing", async () => {
    const created = await createRequest(valid);
    if (!created.success) throw new Error("setup failed");

    const result = await updateRequestStatus(created.request.id, "archived");

    expect(result).toEqual({ success: false, reason: "invalid-status" });
    const [stored] = await listRequests();
    expect(stored.status).toBe("open");
  });

  test("reports an unknown or malformed id as not found", async () => {
    expect(await updateRequestStatus(crypto.randomUUID(), "done")).toEqual({
      success: false,
      reason: "not-found",
    });
    expect(await updateRequestStatus("not-a-uuid", "done")).toEqual({
      success: false,
      reason: "not-found",
    });
  });
});
