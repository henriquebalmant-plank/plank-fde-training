import { fileURLToPath } from "node:url";
import { configDefaults, defineConfig } from "vitest/config";

const path = (relative: string) =>
  // fileURLToPath, not URL.pathname, so a path with spaces stays unencoded.
  fileURLToPath(new URL(relative, import.meta.url));

export default defineConfig({
  test: {
    // Claude Code agent worktrees are separate checkouts of this repo.
    // The public site runs its own tests (pnpm --filter workbot-site test).
    exclude: [...configDefaults.exclude, ".claude/worktrees/**", "site/**"],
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
