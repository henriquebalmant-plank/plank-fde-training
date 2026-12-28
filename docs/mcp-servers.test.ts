// @vitest-environment node
// Checks that docs/mcp-servers.md keeps up with the servers it describes.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { describe, expect, it } from "vitest";

import { databaseServer, MAX_ROWS } from "@/mcp/database";
import { EVENT_LIMIT, posthogServer } from "@/mcp/posthog";

const root = path.resolve(__dirname, "..");
const guidePath = path.join(root, "docs/mcp-servers.md");
const guide = existsSync(guidePath) ? readFileSync(guidePath, "utf8") : "";

async function toolNames(server: McpServer) {
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await server.connect(serverSide);
  const client = new Client({ name: "guide-test", version: "1.0.0" });
  await client.connect(clientSide);
  const { tools } = await client.listTools();
  await client.close();
  return tools.map((tool) => tool.name);
}

describe("docs/mcp-servers.md", () => {
  it("lists every tool each server offers", async () => {
    // Listing tools reaches neither the database nor PostHog.
    const names = [
      ...(await toolNames(databaseServer(async () => []))),
      ...(await toolNames(
        posthogServer({
          host: "https://posthog.invalid",
          projectId: "1",
          personalKey: "made-up",
          fetch,
        }),
      )),
    ];

    expect(names).not.toHaveLength(0);
    // In backticks, so a word such as "query" in a sentence doesn't count.
    expect(names.filter((name) => !guide.includes(`\`${name}\``))).toEqual([]);
  });

  it("names every variable the entry points read", () => {
    const names = readdirSync(path.join(root, "mcp"))
      .filter((file) => file.endsWith(".ts"))
      .flatMap((file) => [
        ...readFileSync(path.join(root, "mcp", file), "utf8").matchAll(
          /process\.env\.(\w+)/g,
        ),
      ])
      .map((match) => match[1]);

    expect(names).not.toHaveLength(0);
    expect(names.filter((name) => !guide.includes(`\`${name}\``))).toEqual([]);
  });

  it("states the current limits", () => {
    expect(guide).toMatch(new RegExp(`\\b${MAX_ROWS} rows\\b`));
    expect(guide).toMatch(new RegExp(`\\b${EVENT_LIMIT} events\\b`));
  });
});
