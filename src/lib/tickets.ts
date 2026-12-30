// Tickets in one shape, whichever system they come from. The terminal chat
// loads this outside Next.js, so it imports neither `server-only` nor
// `@/lib/config`, and functions that need the database take it as a parameter.
import { z } from "zod";

import { repoArgs } from "./github";
import type { Mcp } from "./mcp";

export type Ticket = {
  /** "owner/repo#number" */
  id: string;
  /** The system and the place in it, such as "github:owner/repo". */
  source: string;
  number: number;
  title: string;
  body: string;
  state: "open" | "closed";
  assignee: string | null;
  labels: string[];
  link: string;
  /** ISO 8601. */
  updatedAt: string;
};

/** The most issues GitHub returns in a page. */
const PAGE_SIZE = 100;

// Only the fields of GitHub's answer that a ticket keeps. An empty field is
// left out of the answer.
const PageSchema = z.object({
  issues: z.array(
    z.object({
      number: z.number(),
      title: z.string(),
      body: z.string().nullish(),
      state: z.string(),
      assignees: z
        .array(z.union([z.string(), z.object({ login: z.string() })]))
        .nullish(),
      labels: z
        .array(z.union([z.string(), z.object({ name: z.string() })]))
        .nullish(),
      updated_at: z.string(),
    }),
  ),
  pageInfo: z.object({
    hasNextPage: z.boolean(),
    endCursor: z.string().nullish(),
  }),
});

export const githubSource = (repo: string) => `github:${repo}`;

/**
 * The repository's issues, open and closed, a page at a time. With `since`,
 * only those that changed at or after that time. The oldest change comes
 * first, so a pull that stops halfway can go on from the newest one it stored.
 */
export async function* issuePages(
  mcp: Pick<Mcp, "call">,
  { repo, since }: { repo: string; since?: string },
): AsyncGenerator<Ticket[]> {
  let after: string | undefined;
  do {
    const text = await mcp.call("list_issues", {
      ...repoArgs(repo),
      orderBy: "UPDATED_AT",
      direction: "ASC",
      perPage: PAGE_SIZE,
      ...(since && { since }),
      ...(after && { after }),
    });
    const { issues, pageInfo } = PageSchema.parse(JSON.parse(text));
    yield issues.map((issue) => {
      const assignee = issue.assignees?.[0];
      return {
        id: `${repo}#${issue.number}`,
        source: githubSource(repo),
        number: issue.number,
        title: issue.title,
        body: issue.body ?? "",
        state: issue.state.toLowerCase() === "closed" ? "closed" : "open",
        assignee:
          (typeof assignee === "object" ? assignee.login : assignee) ?? null,
        labels: (issue.labels ?? []).map((label) =>
          typeof label === "object" ? label.name : label,
        ),
        // GitHub's answer has no link.
        link: `https://github.com/${repo}/issues/${issue.number}`,
        updatedAt: issue.updated_at,
      };
    });
    after = pageInfo.hasNextPage
      ? (pageInfo.endCursor ?? undefined)
      : undefined;
  } while (after);
}
