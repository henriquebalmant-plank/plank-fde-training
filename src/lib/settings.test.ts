import { describe, expect, test } from "vitest";

import file from "../../content/defaults.json";
import { allRoutes, resolve, SettingsSchema, TASKS } from "./settings";

const defaults = SettingsSchema.parse(file);
const none = { routes: {} };

describe("content/defaults.json", () => {
  const { routes } = defaults;

  test("every task but the judge has a fallback", () => {
    const alone = TASKS.filter((task) => routes[task].length === 1);
    expect(alone).toEqual(["judge"]);
  });

  test("only pages and the judge start on the large model", () => {
    const large = TASKS.filter((task) => routes[task][0].endsWith("/large"));
    expect(large).toEqual(["generate", "judge"]);
  });

  test("the judge never runs on the chat's first model", () => {
    expect(routes.judge).not.toContain(routes.chat[0]);
  });
});

describe("SettingsSchema", () => {
  test.each([
    ["an unknown route", { chat: ["gemini/small"] }],
    ["a route twice", { chat: [allRoutes[0], allRoutes[0]] }],
    ["no route", { chat: [] }],
  ])("refuses %s, naming the task", (_, change) => {
    const routes = { ...defaults.routes, ...change };
    const { error } = SettingsSchema.safeParse({ ...defaults, routes });
    expect(error?.issues[0].path.slice(0, 2)).toEqual(["routes", "chat"]);
  });
});

describe("resolve", () => {
  test("keeps the defaults when nothing changes them", () => {
    expect(resolve(defaults, {}, none)).toEqual(defaults);
  });

  test("a customer's value replaces its own field only", () => {
    const chat = ["openai/large" as const];
    expect(resolve(defaults, { routes: { chat } }, none)).toEqual({
      ...defaults,
      routes: { ...defaults.routes, chat },
    });
    expect(resolve(defaults, { pageMaxAgeMinutes: 5 }, none)).toEqual({
      ...defaults,
      pageMaxAgeMinutes: 5,
    });
  });

  test("a customer's window replaces its own only", () => {
    const { retention } = resolve(
      defaults,
      { retention: { tracesDays: 7 } },
      none,
    );
    expect(retention).toEqual({ ...defaults.retention, tracesDays: 7 });
  });

  test("a route from the environment goes before the default's", () => {
    const { routes } = resolve(
      defaults,
      {},
      { routes: { chat: "openai/small" } },
    );
    expect(routes).toEqual({
      ...defaults.routes,
      chat: ["openai/small", ...defaults.routes.chat],
    });
  });

  test("and before the customer's, repeating none", () => {
    const chat = ["openai/large" as const, "openai/small" as const];
    const env = { routes: { chat: "openai/small" as const } };
    const { routes } = resolve(defaults, { routes: { chat } }, env);
    expect(routes.chat).toEqual(["openai/small", "openai/large"]);
  });

  test("changes no input", () => {
    const before = structuredClone(defaults);
    resolve(defaults, {}, { routes: { chat: "openai/small" } });
    expect(defaults).toEqual(before);
  });
});
