import { NextRequest } from "next/server";
import { expect, test } from "vitest";

import { GET } from "./route";

test("serves the workflow, its failure handler, the reminders, the watch and the sync", async () => {
  const response = await GET(
    new NextRequest("http://localhost:3000/api/inngest"),
    { params: Promise.resolve({}) },
  );
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({ function_count: 5 });
});
