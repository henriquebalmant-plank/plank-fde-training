import type { MetadataRoute } from "next";

// Crawlers may index the pages but not the API routes, which return JSON
// for tools rather than content for people.
export default function robots(): MetadataRoute.Robots {
  return {
    rules: {
      userAgent: "*",
      allow: "/",
      disallow: "/api/",
    },
  };
}
