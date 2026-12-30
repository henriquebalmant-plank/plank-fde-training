import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  /* config options here */
  // Fixes the customer when the build starts, so that `next start` and the
  // prerendered pages serve the same one: a customer is a build.
  env: { CUSTOMER: process.env.CUSTOMER || "fieldstone-supply" },
  cacheComponents: true,
  partialPrefetching: true,
  // PGlite loads its extensions from files beside its code. Bundled, it can't
  // find them, and every page that reads the database fails in development.
  serverExternalPackages: [
    "@electric-sql/pglite",
    "@electric-sql/pglite-pgvector",
  ],
  // The knowledge tools of the chat and of a request's investigation read
  // these files at run time. Listed here so the deployed functions have them
  // whatever the build traces on its own. /admin/evals reads its files too.
  // Every function reads the customer's files and the rules when it starts.
  outputFileTracingIncludes: {
    "/*": ["./content/customers/*", "./content/rules.rules"],
    "/api/chat": ["./content/knowledge*/*/*.md"],
    "/requests/*": ["./content/knowledge*/*/*.md"],
    "/admin/evals": [
      "./content/eval/scoreboard.jsonl",
      "./content/eval/fleet.json",
      "./docs/frameworks.md",
    ],
  },
  experimental: {
    // For forbidden(), which shows src/app/forbidden.tsx.
    authInterrupts: true,
    // Recordings are uploaded to a Server Action on the request page.
    serverActions: { bodySizeLimit: "50mb" },
    // Proxy runs on that page too, and cuts a body off at 10 MB by default.
    proxyClientMaxBodySize: "50mb",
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
