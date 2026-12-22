import { beforeEach, describe, expect, test } from "vitest";

import { query } from "@/lib/db";
import { latestReport, saveReport } from "@/lib/reports";
import { createRequest } from "@/lib/requests";

const findings = [
  {
    fact: "Refunds over $500 need a manager",
    source: "policies/refunds#Approval limits",
  },
  { fact: 'The form is called "R-2"', source: "https://example.com/r2" },
];

async function storedRequestId(): Promise<string> {
  const result = await createRequest({
    title: "Refund for order 1042",
    details: "Who has to approve it?",
    team: "finance",
  });
  if (!result.success) throw new Error("setup failed");
  return result.request.id;
}

beforeEach(async () => {
  // Reports go with their requests.
  await query("delete from requests");
});

describe("latestReport", () => {
  test("returns the newest report with its findings parsed", async () => {
    const id = await storedRequestId();
    await saveReport(id, { report: "Old", findings: [], total: 0.01 });
    const saved = await saveReport(id, {
      report: "A manager approves it.",
      findings,
      total: 0.0425,
    });

    const report = await latestReport(id);

    expect(report).toEqual(saved);
    expect(report).toMatchObject({
      requestId: id,
      report: "A manager approves it.",
      findings,
      dollars: 0.0425,
    });
    expect(report?.createdAt).toBeInstanceOf(Date);
  });

  test("returns only the request's own report", async () => {
    const id = await storedRequestId();
    const other = await storedRequestId();
    await saveReport(other, { report: "Other", findings, total: 0 });

    expect(await latestReport(id)).toBeUndefined();
  });

  test("returns undefined for an id that isn't a UUID", async () => {
    expect(await latestReport("no-such-id")).toBeUndefined();
  });
});

test("a report is deleted with its request", async () => {
  const id = await storedRequestId();
  await saveReport(id, { report: "Done", findings, total: 0 });

  await query("delete from requests where id = $1", [id]);

  expect(await query("select id from reports")).toEqual([]);
});
