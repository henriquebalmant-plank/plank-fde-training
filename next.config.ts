import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  /* config options here */
  cacheComponents: true,
  partialPrefetching: true,
  // The knowledge tools of the chat and of a request's investigation read
  // these files at run time. Listed here so the deployed functions have them
  // whatever the build traces on its own.
  outputFileTracingIncludes: {
    "/api/chat": ["./content/knowledge/*/*.md"],
    "/requests/*": ["./content/knowledge/*/*.md"],
  },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
