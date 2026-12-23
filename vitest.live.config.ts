import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

import { TASKS } from "./src/lib/routing";

const path = (relative: string) =>
  fileURLToPath(new URL(relative, import.meta.url));

/**
 * Reads KEY=value lines from .env.local; a missing file gives no variables.
 * An empty value never overrides a variable already set in the shell.
 */
function readEnvFile(file: string): Record<string, string> {
  let text: string;
  try {
    text = readFileSync(file, "utf8");
  } catch {
    return {};
  }
  const env: Record<string, string> = {};
  for (const line of text.split("\n")) {
    const match = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/);
    if (!match) continue;
    const [, name, raw] = match;
    const value = raw.replace(/^(["'])(.*)\1$/, "$2");
    if (value === "" && process.env[name] !== undefined) continue;
    env[name] = value;
  }
  return env;
}

// Live tests call the real APIs and cost money: run them with
// `pnpm test:live`, never from `pnpm test` or CI.
export default defineConfig({
  test: {
    include: ["src/**/*.live.test.ts"],
    env: {
      ...readEnvFile(".env.local"),
      // Every task runs on the small model, and never on a real database.
      ROUTES: TASKS.map((task) => `${task}=anthropic/small`).join(),
      DATABASE_URL: "memory://",
    },
    // The same aliases as vitest.config.mts, which explains them.
    alias: {
      "@/": path("./src/"),
      "server-only": path(
        "./node_modules/next/dist/compiled/server-only/empty.js",
      ),
    },
    testTimeout: 180_000,
    // Show what live tests log, such as a tool call, even when they pass.
    silent: false,
  },
});
