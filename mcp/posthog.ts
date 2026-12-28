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

const projectId = process.env.POSTHOG_PROJECT_ID ?? "";
const personalKey = process.env.POSTHOG_PERSONAL_KEY ?? "";

// Name every missing variable at once, so one run is enough to fix them all.
if (!projectId || !personalKey) {
  const missing = [
    !projectId && "POSTHOG_PROJECT_ID",
    !personalKey && "POSTHOG_PERSONAL_KEY",
  ].filter(Boolean);
  console.error(
    `The PostHog MCP server needs ${missing.join(" and ")} set (see .env.example).`,
  );
  process.exit(1);
}

const server = posthogServer({
  host: API_HOST,
  projectId,
  personalKey,
  fetch,
});

// No top-level await: this package isn't "type": "module", so tsx runs this
// file as CommonJS.
server.connect(new StdioServerTransport()).catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
