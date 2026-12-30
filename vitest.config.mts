import { fileURLToPath } from "node:url";
import { configDefaults, defineConfig } from "vitest/config";

const path = (relative: string) =>
  // fileURLToPath, not URL.pathname, so a path with spaces stays unencoded.
  fileURLToPath(new URL(relative, import.meta.url));

export default defineConfig({
  test: {
    // Claude Code agent worktrees are separate checkouts of this repo.
    // The public site runs its own tests (pnpm --filter workbot-site test).
    // Live tests call real APIs; they run only with pnpm test:live.
    exclude: [
      ...configDefaults.exclude,
      ".claude/worktrees/**",
      "site/**",
      "**/*.live.test.ts",
    ],
    // Tests run against an in-memory database, never your local Postgres.
    // Each test file runs in its own worker, so each gets its own database.
    env: { DATABASE_URL: "memory://", DATABASE_URL_UNPOOLED: "" },
    alias: {
      "@/": path("./src/"),
      // Next.js resolves `import "server-only"` to its empty build when
      // compiling server code; outside Next.js it throws. Tests run on the
      // server side, so give them the empty build too.
      "server-only": path(
        "./node_modules/next/dist/compiled/server-only/empty.js",
      ),
    },
  },
});
