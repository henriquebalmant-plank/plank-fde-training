import { fileURLToPath } from "node:url";
import { configDefaults, defineConfig } from "vitest/config";

export default defineConfig({
  // fileURLToPath, not URL.pathname, so a path with spaces stays unencoded.
  test: {
    // Claude Code agent worktrees are separate checkouts of this repo.
    exclude: [...configDefaults.exclude, ".claude/worktrees/**"],
    alias: { "@/": fileURLToPath(new URL("./src/", import.meta.url)) },
  },
});
