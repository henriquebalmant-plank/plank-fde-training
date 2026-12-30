// The second customer, from its file alone: CUSTOMER is set before any module
// loads, and no code names it.
import { afterAll, beforeAll, expect, test, vi } from "vitest";

beforeAll(() => {
  vi.resetModules();
  vi.stubEnv("CUSTOMER", "harbor-dental");
  vi.stubEnv("ROUTES", "");
});
afterAll(() => {
  vi.unstubAllEnvs();
});

test("has its own name and teams", async () => {
  const { customer } = await import("./customer");
  const { NewRequestSchema, TEAMS } = await import("./teams");
  expect(customer).toMatchObject({ id: "harbor-dental", assistant: "Pearl" });
  expect(TEAMS).toEqual(["clinical", "frontdesk", "billing", "practice"]);

  const request = { title: "A", details: "B" };
  const files = (team: string) =>
    NewRequestSchema.safeParse({ ...request, team }).success;
  expect(files("clinical")).toBe(true);
  expect(files("engineering")).toBe(false);
});

test("has its own prompt", async () => {
  const { SYSTEM_PROMPT } = await import("./system-prompt");
  expect(SYSTEM_PROMPT).toContain("You are Pearl,");
  expect(SYSTEM_PROMPT).toContain("Billing for insurance claims");
  expect(SYSTEM_PROMPT).not.toMatch(/WorkBot|Engineering|People|undefined/);
});

test("overrides the chat's route and keeps the other defaults", async () => {
  const { modelFor } = await import("./models");
  expect(modelFor("chat").modelId).toBe("claude-sonnet-5-5");
  expect(modelFor("triage").modelId).toBe("claude-haiku-5-5");
});

test("config has its id", async () => {
  expect((await import("./config")).config.customer).toBe("harbor-dental");
});

test("reads and searches only its own documents", async () => {
  const { find, listDocuments } = await import("./knowledge");
  const { query } = await import("./db");
  const { SECTIONS } = await import("./sections");
  const paths = (await listDocuments(SECTIONS)).map(({ path }) => path);
  expect(paths).toHaveLength(7);

  const { matches } = await find(query, "refund approval limits");
  expect(matches[0]).toMatchObject({ path: "policies/refunds" });
  expect(matches[0].text).toContain("$150");
  for (const { path } of matches) expect(paths).toContain(path);
});

test("runs the product's rules, and none of Fieldstone Supply's", async () => {
  const { rules } = await import("./rules");
  expect(rules.map(({ id }) => id)).toEqual([
    "contact-phone",
    "contact-company",
    "invoice-over-5000",
  ]);
});
