import { describe, expect, test } from "vitest";

import { NewRequestSchema, RequestFilterSchema } from "@/lib/request-model";

describe("NewRequestSchema", () => {
  const valid = {
    title: "New laptop",
    details: "My laptop no longer charges.",
    team: "operations",
  };

  test("counts a line break as one character", () => {
    const details = "a\n".repeat(20) + "a".repeat(1950);
    expect(details).toHaveLength(1990);

    const result = NewRequestSchema.safeParse({
      ...valid,
      details: details.replaceAll("\n", "\r\n"),
    });

    expect(result.data?.details).toBe(details);
  });

  test("removes NUL characters from the title and details", () => {
    const result = NewRequestSchema.parse({
      ...valid,
      title: "a\0b",
      details: "a\0b",
    });

    expect(result.title).toBe("ab");
    expect(result.details).toBe("ab");
  });

  test("refuses a title that is only NUL characters", () => {
    const result = NewRequestSchema.safeParse({ ...valid, title: "\0\0" });

    expect(result.error?.issues).toMatchObject([
      { path: ["title"], message: "Enter a title." },
    ]);
  });
});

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
