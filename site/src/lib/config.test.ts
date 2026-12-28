import { afterEach, describe, expect, test, vi } from "vitest";

/** Loads config.ts afresh with the two variables it reads; "" is unset. */
async function loadConfig({ vercelEnv = "", appUrl = "" } = {}) {
  vi.resetModules();
  vi.stubEnv("VERCEL_ENV", vercelEnv);
  vi.stubEnv("WORKBOT_APP_URL", appUrl);
  return (await import("./config")).config;
}

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("config.appUrl", () => {
  test("requires WORKBOT_APP_URL on Vercel", async () => {
    for (const vercelEnv of ["production", "preview"]) {
      await expect(loadConfig({ vercelEnv })).rejects.toThrow(
        /WORKBOT_APP_URL/,
      );
    }
  });

  test("falls back to localhost on your machine", async () => {
    const config = await loadConfig();
    expect(config.appUrl).toBe("http://localhost:3000/");
  });

  test("falls back to localhost in Vercel's development environment", async () => {
    const config = await loadConfig({ vercelEnv: "development" });
    expect(config.appUrl).toBe("http://localhost:3000/");
  });

  test("refuses a relative or non-http URL", async () => {
    for (const appUrl of ["/app", "ftp://x.example"]) {
      await expect(loadConfig({ appUrl })).rejects.toThrow(/WORKBOT_APP_URL/);
    }
  });

  test("returns the configured URL", async () => {
    const config = await loadConfig({
      vercelEnv: "production",
      appUrl: "https://app.example.com",
    });
    expect(config.appUrl).toBe("https://app.example.com/");
  });
});
