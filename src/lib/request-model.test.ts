import { describe, expect, test } from "vitest";

import { RequestFilterSchema } from "@/lib/request-model";

describe("RequestFilterSchema", () => {
  test("keeps a valid team or status", () => {
    expect(RequestFilterSchema.parse({ team: "design" })).toEqual({
      team: "design",
    });
    expect(RequestFilterSchema.parse({ status: "in_progress" })).toEqual({
      status: "in_progress",
    });
  });

  test("combines team and status", () => {
    expect(
      RequestFilterSchema.parse({ team: "finance", status: "done" }),
    ).toEqual({ team: "finance", status: "done" });
  });

  test("turns an unknown, empty or repeated value into undefined", () => {
    expect(RequestFilterSchema.parse({ team: "legal", status: "" })).toEqual({
      team: undefined,
      status: undefined,
    });
    expect(
      RequestFilterSchema.parse({ team: ["design", "finance"] }).team,
    ).toBeUndefined();
  });

  test("keeps the valid filter when the other one is unknown", () => {
    expect(
      RequestFilterSchema.parse({ team: "people", status: "closed" }),
    ).toEqual({ team: "people", status: undefined });
  });

  test("ignores other params and accepts no params", () => {
    expect(RequestFilterSchema.parse({ page: "2" })).toEqual({});
  });
});
