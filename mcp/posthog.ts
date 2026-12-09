// Entry point for the PostHog MCP server, served over stdio. Claude Code
// starts it from .mcp.json with `node --env-file-if-exists=.env.local`, so
// the variables below come from .env.local. This runs outside Next.js, so it
// reads its own variables instead of importing src/lib/config.ts (which
// imports server-only and throws here). See AGENTS.md.
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { posthogServer } from "@/mcp/posthog";

// The project lives on PostHog's US cloud. The API host is us.posthog.com,
// not the us.i.posthog.com capture host.
const API_HOST = "https://us.posthog.com";

function required(name: string, value: string | undefined): string {
  if (!value) {
    throw new Error(`${name} is not set. Add it to .env.local.`);
  }
  return value;
}

const server = posthogServer({
  host: API_HOST,
  projectId: required("POSTHOG_PROJECT_ID", process.env.POSTHOG_PROJECT_ID),
  personalKey: required(
    "POSTHOG_PERSONAL_KEY",
    process.env.POSTHOG_PERSONAL_KEY,
  ),
  fetch,
});

// No top-level await: this package isn't "type": "module", so tsx runs this
// file as CommonJS.
server.connect(new StdioServerTransport()).catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
