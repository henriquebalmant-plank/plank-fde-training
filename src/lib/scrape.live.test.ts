import { createAnthropic } from "@ai-sdk/anthropic";
import { expect, test } from "vitest";
import { z } from "zod";

import { scrape } from "./scrape";
import { guardedFetch } from "./web";

/** news.ycombinator.com/robots.txt asks for 30 seconds between requests. */
const CRAWL_DELAY_MS = 30_000;

/** guardedFetch, waiting out the crawl delay before every request but the first. */
function politeFetch(): typeof fetch {
  let requests = 0;
  return async (input, init) => {
    if (requests++ > 0) {
      await new Promise((resolve) => setTimeout(resolve, CRAWL_DELAY_MS));
    }
    // A new time limit: the one in `init` started before the wait.
    return guardedFetch(input, {
      ...init,
      signal: AbortSignal.timeout(10_000),
    });
  };
}

const Story = z.object({
  title: z.string().describe("The story's headline"),
  site: z
    .string()
    .nullable()
    .describe("The site in brackets after the headline, such as github.com"),
  points: z.number().nullable().describe("The story's points"),
});

// Calls the real Anthropic API twice with claude-haiku-5-5: a few cents at most.
test("claude-haiku-5-5 reads the first 2 pages of Hacker News", async () => {
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) {
    throw new Error(
      "Add ANTHROPIC_API_KEY to .env.local to run pnpm test:live",
    );
  }
  const stories = await scrape(
    "https://news.ycombinator.com/",
    Story,
    createAnthropic({ apiKey })("claude-haiku-5-5"),
    { pages: 2, fetch: politeFetch() },
  );
  console.log(`${stories.length} stories`, stories);

  // A page holds 30, so more than 30 means the next link was followed.
  expect(stories.length).toBeGreaterThan(30);
});
