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

describe("the model keys and ROUTES", () => {
  const KEYS = {
    ANTHROPIC_API_KEY: "a",
    OPENAI_API_KEY: "o",
    BRAVE_SEARCH_KEY: "b",
    VOYAGE_API_KEY: "v",
  };

  test("are all optional", async () => {
    const config = await loadConfig({
      ROUTES: "",
      ANTHROPIC_API_KEY: "",
      OPENAI_API_KEY: "",
      BRAVE_SEARCH_KEY: "",
      VOYAGE_API_KEY: "",
    });
    expect(config.routes).toEqual({});
    expect(config.anthropicApiKey).toBeUndefined();
    expect(config.openaiApiKey).toBeUndefined();
    expect(config.braveSearchKey).toBeUndefined();
    expect(config.voyageApiKey).toBeUndefined();
  });

  test("are read when set", async () => {
    const config = await loadConfig({ ...KEYS, ROUTES: "chat=openai/large" });
    expect(config.routes).toEqual({ chat: "openai/large" });
    expect(config.anthropicApiKey).toBe("a");
    expect(config.openaiApiKey).toBe("o");
    expect(config.braveSearchKey).toBe("b");
    expect(config.voyageApiKey).toBe("v");
  });

  test("refuse a wrong route", async () => {
    await expect(
      loadConfig({ ROUTES: "chat=anthropic/medium" }),
    ).rejects.toThrow('Invalid ROUTES pair "chat=anthropic/medium"');
  });
});

describe("config.databaseUrl", () => {
  const POOLED = "postgres://pooled/workbot";
  const UNPOOLED = "postgres://direct/workbot";

  test.each([
    ["the unpooled URL first", POOLED, UNPOOLED, UNPOOLED],
    ["DATABASE_URL without it", POOLED, "", POOLED],
    ["an in-memory database over both", "memory://", UNPOOLED, "memory://"],
  ])("takes %s", async (_what, url, unpooled, expected) => {
    const config = await loadConfig({
      DATABASE_URL: url,
      DATABASE_URL_UNPOOLED: unpooled,
    });
    expect(config.databaseUrl).toBe(expected);
  });
});

describe("OUTAGE", () => {
  const DATABASE_URL = "memory://";

  test.each(["", "development"])("is read when VERCEL_ENV is %j", async (e) => {
    const env = { DATABASE_URL, VERCEL_ENV: e };
    const config = await loadConfig({ ...env, OUTAGE: "anthropic" });
    expect(config.outage).toBe("anthropic");
    expect((await loadConfig({ ...env, OUTAGE: "" })).outage).toBeUndefined();
  });

  test.each(["production", "preview"])("is refused in %s", async (e) => {
    const env = { DATABASE_URL, VERCEL_ENV: e };
    await expect(loadConfig({ ...env, OUTAGE: "anthropic" })).rejects.toThrow(
      `OUTAGE can't be set on Vercel (${e})`,
    );
    expect((await loadConfig({ ...env, OUTAGE: "" })).outage).toBeUndefined();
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

describe("config.github", () => {
  test("is empty when nothing is set", async () => {
    const config = await loadConfig({
      GITHUB_TOKEN: "",
      GITHUB_REPO: "",
      GITHUB_WEBHOOK_SECRET: "",
    });
    expect(config.github).toEqual({
      token: undefined,
      repo: undefined,
      webhookSecret: undefined,
    });
  });

  test("takes a token, a repository and a webhook secret", async () => {
    const config = await loadConfig({
      GITHUB_TOKEN: "github_pat_x",
      GITHUB_REPO: "acme/desk.v2",
      GITHUB_WEBHOOK_SECRET: "a-secret",
    });
    expect(config.github).toEqual({
      token: "github_pat_x",
      repo: "acme/desk.v2",
      webhookSecret: "a-secret",
    });
  });

  test.each(["desk", "acme/", "https://github.com/acme/desk"])(
    "refuses the repository %s",
    async (value) => {
      await expect(loadConfig({ GITHUB_REPO: value })).rejects.toThrow(
        `Invalid GITHUB_REPO "${value}"`,
      );
    },
  );
});
