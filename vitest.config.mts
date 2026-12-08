import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  // fileURLToPath, not URL.pathname, so a path with spaces stays unencoded.
  test: { alias: { "@/": fileURLToPath(new URL("./src/", import.meta.url)) } },
});
