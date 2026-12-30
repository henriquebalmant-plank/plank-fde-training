import { afterEach, expect, test, vi } from "vitest";

import { settingsWith } from "../src/lib/customer";
import { modelFor, settings } from "./models";

function stub(env: Record<string, string>) {
  const unset = {
    ANTHROPIC_API_KEY: "",
    OPENAI_API_KEY: "",
    ROUTES: "",
    OUTAGE: "",
  };
  for (const [name, value] of Object.entries({ ...unset, ...env })) {
    vi.stubEnv(name, value);
  }
}

afterEach(() => {
  vi.unstubAllEnvs();
});

test("settings reads the keys, ROUTES and OUTAGE, and empty is unset", () => {
  stub({ ANTHROPIC_API_KEY: "a", ROUTES: "judge=anthropic/large" });
  expect(settings()).toEqual({
    keys: { anthropic: "a", openai: undefined },
    db: undefined,
    routes: settingsWith({ judge: "anthropic/large" }).routes,
    outage: undefined,
  });
  stub({ OUTAGE: "anthropic" });
  expect(settings().outage).toBe("anthropic");
});

test("modelFor follows ROUTES", () => {
  stub({ ANTHROPIC_API_KEY: "a", ROUTES: "judge=anthropic/large" });
  expect(modelFor("read").modelId).toBe("claude-haiku-5-5");
  expect(modelFor("judge").modelId).toBe("claude-sonnet-5-5");
});

test("modelFor names the missing key of the task's provider", () => {
  stub({ ROUTES: "judge=openai/small" });
  expect(() => modelFor("read")).toThrow("Add ANTHROPIC_API_KEY");
  expect(() => modelFor("judge")).toThrow("Add OPENAI_API_KEY");
});
