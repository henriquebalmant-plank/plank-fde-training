// @vitest-environment node
// Starts the MCP entry points in mcp/ as real processes, the way .mcp.json
// does but without --env-file, so an import that only works inside Next.js
// fails here. Nothing reaches the network: listing tools needs neither the
// database nor PostHog.
import { execFile } from "node:child_process";

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { describe, expect, it } from "vitest";

const TIMEOUT_MS = 30_000;

const args = (file: string) => ["--import", "tsx", file];

/** Runs an entry point that should give up, with only `env` set. */
function run(file: string, env: Record<string, string> = {}) {
  return new Promise<{ code: unknown; stderr: string }>((resolve) => {
    execFile(
      process.execPath,
      args(file),
      // The cast is for Next's types, which make NODE_ENV required.
      { env: env as NodeJS.ProcessEnv, timeout: TIMEOUT_MS },
      (error, _stdout, stderr) =>
        resolve({ code: error ? error.code : 0, stderr }),
    );
  });
}

async function toolCount(file: string, env: Record<string, string>) {
  const client = new Client({ name: "entrypoints-test", version: "1.0.0" });
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: args(file),
    env,
    stderr: "ignore",
  });
  try {
    await client.connect(transport);
    const { tools } = await client.listTools();
    return tools.length;
  } finally {
    await client.close();
  }
}

describe("MCP entry points", { timeout: TIMEOUT_MS }, () => {
  it("posthog names every missing variable without a stack trace", async () => {
    const { code, stderr } = await run("mcp/posthog.ts");

    expect(code).toBe(1);
    expect(stderr).toContain("POSTHOG_PROJECT_ID");
    expect(stderr).toContain("POSTHOG_PERSONAL_KEY");
    expect(stderr).not.toMatch(/^\s*at /m);
  });

  it("database asks for a postgres:// URL", async () => {
    const { code, stderr } = await run("mcp/database.ts");

    expect(code).toBe(1);
    expect(stderr).toContain("DATABASE_URL");
  });

  it("both servers list their tools over stdio", async () => {
    const counts = await Promise.all([
      toolCount("mcp/database.ts", {
        DATABASE_URL: "postgres://user:password@127.0.0.1:1/none",
      }),
      toolCount("mcp/posthog.ts", {
        POSTHOG_PROJECT_ID: "1",
        POSTHOG_PERSONAL_KEY: "phx_made_up",
      }),
    ]);

    expect(counts).toEqual([3, 3]);
  });
});
