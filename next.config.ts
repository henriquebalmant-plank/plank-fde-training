import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  /* config options here */
  cacheComponents: true,
  partialPrefetching: true,
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
  async redirects() {
    return [
      // Settings moved into the admin console (WB-11); keep old links working.
      { source: "/settings", destination: "/admin/settings", permanent: true },
    ];
  },
};

export default nextConfig;
