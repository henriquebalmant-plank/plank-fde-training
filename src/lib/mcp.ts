// The client side of the Model Context Protocol: connect to a server, list its
// tools and call them. The terminal chat loads this outside Next.js, so it
// imports neither `server-only` nor `@/lib/config`.
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import type { Transport } from "@modelcontextprotocol/sdk/shared/transport.js";
import type {
  CallToolResult,
  Tool as McpTool,
} from "@modelcontextprotocol/sdk/types.js";

/** A call is cut off after this long, so no write outlives it. */
export const CALL_TIMEOUT_MS = 60_000;

export type Mcp = {
  tools: McpTool[];
  /** Runs a tool and returns its text. Throws the server's message on failure. */
  call(name: string, args?: Record<string, unknown>): Promise<string>;
  close(): Promise<void>;
};

/** Connects and lists the tools. A refused token throws here, before any call. */
export async function connectMcp(transport: Transport): Promise<Mcp> {
  const client = new Client({ name: "workbot", version: "1.0.0" });
  const options = { timeout: CALL_TIMEOUT_MS };
  try {
    await client.connect(transport, options);
    const tools: McpTool[] = [];
    let cursor: string | undefined;
    do {
      const page = await client.listTools({ cursor }, options);
      tools.push(...page.tools);
      cursor = page.nextCursor;
    } while (cursor);
    return {
      tools,
      async call(name, args = {}) {
        const result = (await client.callTool(
          { name, arguments: args },
          undefined,
          options,
        )) as CallToolResult;
        const text = result.content
          .flatMap((part) => (part.type === "text" ? [part.text] : []))
          .join("\n");
        if (result.isError) throw new Error(text || `${name} failed`);
        return text;
      },
      close: () => client.close(),
    };
  } catch (error) {
    // A failure to close must not hide why the connection failed.
    await client.close().catch(() => {});
    throw error;
  }
}

/** The transport to a server on the web, with a bearer token. */
export function remote(
  url: string,
  token: string,
  headers: Record<string, string> = {},
): Transport {
  return new StreamableHTTPClientTransport(new URL(url), {
    requestInit: { headers: { ...headers, Authorization: `Bearer ${token}` } },
  });
}

/** Opens a connection for `fn`, and closes it even when `fn` throws. */
export async function withMcp<T>(
  connect: () => Promise<Mcp>,
  fn: (mcp: Mcp) => Promise<T>,
): Promise<T> {
  const mcp = await connect();
  try {
    return await fn(mcp);
  } finally {
    // The work is done or has failed already: a failed close changes neither.
    await mcp.close().catch(() => {});
  }
}
