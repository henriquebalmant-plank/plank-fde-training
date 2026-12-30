// GitHub issues, WorkBot's ticketing system, through GitHub's own MCP server.
// The terminal chat loads this outside Next.js, so it imports neither
// `server-only` nor `@/lib/config`: the token and the repository come in as
// options.
import { connectMcp, remote, type Mcp } from "./mcp";

export const GITHUB_MCP_URL = "https://api.githubcopilot.com/mcp/";

export type GitHub = {
  token: string;
  /** "owner/name" */
  repo: string;
};

/** Whether a ticketing system is configured: both values are set. */
export function githubEnabled(options: Partial<GitHub>): options is GitHub {
  return Boolean(options.token && options.repo);
}

/** Connects to GitHub's server with only its tools for issues. */
export function githubConnect({ token }: GitHub): () => Promise<Mcp> {
  return () =>
    connectMcp(remote(GITHUB_MCP_URL, token, { "X-MCP-Toolsets": "issues" }));
}

/** The `owner` and `repo` arguments that GitHub's tools take. */
export function repoArgs(repo: string): { owner: string; repo: string } {
  const [owner, name] = repo.split("/");
  return { owner, repo: name };
}
