import path from "node:path";
import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  cacheComponents: true,
  partialPrefetching: true,
  turbopack: {
    // Turbopack would pick the repo root as its root (that's where
    // pnpm-lock.yaml is) and then treat the root app's src/proxy.ts as this
    // site's Proxy. Rooting it here keeps the two apps apart.
    root: import.meta.dirname,
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
  experimental: {
    // pnpm links site/node_modules to packages in the root node_modules
    // store, outside the root above; let Turbopack follow those links.
    turbopackAdditionalRoots: {
      workspaceStore: {
        path: path.join(import.meta.dirname, "../node_modules"),
      },
    },
  },
};

export default nextConfig;
