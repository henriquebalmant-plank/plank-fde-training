import { afterEach, describe, expect, test, vi } from "vitest";

/** Loads config.ts afresh with the given environment. */
async function loadConfig(env: Record<string, string>) {
  vi.resetModules();
  for (const [name, value] of Object.entries(env)) vi.stubEnv(name, value);
  return (await import("./config")).config;
}

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("config.posthog", () => {
  test("is off with the US host when nothing is set", async () => {
    const config = await loadConfig({ POSTHOG_KEY: "", POSTHOG_HOST: "" });
    expect(config.posthog).toEqual({
      key: undefined,
      host: "https://us.i.posthog.com",
    });
  });

  test("takes a project key and a host without its trailing slash", async () => {
    const config = await loadConfig({
      POSTHOG_KEY: "phc_abc",
      POSTHOG_HOST: "https://eu.i.posthog.com/",
    });
    expect(config.posthog).toEqual({
      key: "phc_abc",
      host: "https://eu.i.posthog.com",
    });
  });

  test("refuses a personal key", async () => {
    await expect(loadConfig({ POSTHOG_KEY: "phx_secret" })).rejects.toThrow(
      'starting with "phc_"',
    );
  });

  test("refuses a plain http host except on this machine", async () => {
    await expect(
      loadConfig({ POSTHOG_HOST: "http://posthog.example" }),
    ).rejects.toThrow("Invalid POSTHOG_HOST");
    await expect(loadConfig({ POSTHOG_HOST: "not a url" })).rejects.toThrow(
      "Invalid POSTHOG_HOST",
    );
    const config = await loadConfig({ POSTHOG_HOST: "http://localhost:8000" });
    expect(config.posthog.host).toBe("http://localhost:8000");
  });
});

describe("config.chat", () => {
  const unset = {
    CHAT_PROVIDER: "",
    CHAT_MODEL: "",
    ANTHROPIC_API_KEY: "",
    OPENAI_API_KEY: "",
    BRAVE_SEARCH_KEY: "",
    VOYAGE_API_KEY: "",
  };

  test("defaults to Anthropic, with every key optional", async () => {
    const config = await loadConfig(unset);
    expect(config.chat).toEqual({ provider: "anthropic", model: undefined });
    expect(config.anthropicApiKey).toBeUndefined();
    expect(config.openaiApiKey).toBeUndefined();
    expect(config.braveSearchKey).toBeUndefined();
    expect(config.voyageApiKey).toBeUndefined();
  });

  test("takes a provider, a model and the keys", async () => {
    const config = await loadConfig({
      CHAT_PROVIDER: "openai",
      CHAT_MODEL: "some-model",
      ANTHROPIC_API_KEY: "a",
      OPENAI_API_KEY: "o",
      BRAVE_SEARCH_KEY: "b",
      VOYAGE_API_KEY: "v",
    });
    expect(config.chat).toEqual({ provider: "openai", model: "some-model" });
    expect(config.anthropicApiKey).toBe("a");
    expect(config.openaiApiKey).toBe("o");
    expect(config.braveSearchKey).toBe("b");
    expect(config.voyageApiKey).toBe("v");
  });

  test("refuses an unknown provider", async () => {
    await expect(
      loadConfig({ ...unset, CHAT_PROVIDER: "gemini" }),
    ).rejects.toThrow('Invalid CHAT_PROVIDER "gemini"');
  });
});

describe("config.inngest", () => {
  test("has no keys when they are unset or empty", async () => {
    const config = await loadConfig({
      INNGEST_EVENT_KEY: "",
      INNGEST_SIGNING_KEY: "",
    });
    expect(config.inngest).toEqual({
      eventKey: undefined,
      signingKey: undefined,
    });
  });

  test("takes both keys", async () => {
    const config = await loadConfig({
      INNGEST_EVENT_KEY: "event",
      INNGEST_SIGNING_KEY: "signkey-test-abc",
    });
    expect(config.inngest).toEqual({
      eventKey: "event",
      signingKey: "signkey-test-abc",
    });
  });
});

describe("config.alertDailyDollars", () => {
  test("is 5 when it is unset or empty", async () => {
    const config = await loadConfig({ ALERT_DAILY_DOLLARS: "" });
    expect(config.alertDailyDollars).toBe(5);
  });

  test("takes a positive number", async () => {
    const config = await loadConfig({ ALERT_DAILY_DOLLARS: "0.5" });
    expect(config.alertDailyDollars).toBe(0.5);
  });

  test.each(["0", "-1", "five", "$5", "Infinity"])(
    "refuses %s",
    async (value) => {
      await expect(loadConfig({ ALERT_DAILY_DOLLARS: value })).rejects.toThrow(
        `Invalid ALERT_DAILY_DOLLARS "${value}"`,
      );
    },
  );
});
