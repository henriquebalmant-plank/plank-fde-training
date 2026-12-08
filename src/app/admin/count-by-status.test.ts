import { describe, expect, test } from "vitest";

import { countByStatus } from "@/app/admin/count-by-status";

describe("countByStatus", () => {
  test("gives 0 for every status when there are no requests", () => {
    expect(countByStatus([])).toEqual({ open: 0, in_progress: 0, done: 0 });
  });

  test("counts the requests with each status", () => {
    const counts = countByStatus([
      { status: "open" },
      { status: "done" },
      { status: "open" },
      { status: "open" },
    ]);

    expect(counts).toEqual({ open: 3, in_progress: 0, done: 1 });
  });
});
