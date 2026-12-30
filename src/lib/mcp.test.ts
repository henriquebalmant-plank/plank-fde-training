import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { describe, expect, test, vi } from "vitest";
import { z } from "zod";

import { connectMcp, withMcp, type Mcp } from "./mcp";

/** A client of a server with 2 tools: one echoes, one fails. */
async function connect(): Promise<Mcp> {
  const server = new McpServer({ name: "test", version: "1.0.0" });
  server.registerTool(
    "echo",
    { inputSchema: { text: z.string() } },
    ({ text }) => ({
      content: [
        { type: "text", text },
        { type: "text", text: "again" },
      ],
    }),
  );
  server.registerTool("fail", {}, () => ({
    isError: true,
    content: [{ type: "text", text: "The repository is gone." }],
  }));
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await server.connect(serverSide);
  return connectMcp(clientSide);
}

describe("connectMcp", () => {
  test("lists the tools and joins the text a call returns", async () => {
    const mcp = await connect();
    expect(mcp.tools.map((t) => t.name)).toEqual(["echo", "fail"]);
    expect(await mcp.call("echo", { text: "hello" })).toBe("hello\nagain");
  });

  test("throws the server's message when a tool fails", async () => {
    const mcp = await connect();
    await expect(mcp.call("fail")).rejects.toThrow("The repository is gone.");
  });
});

describe("withMcp", () => {
  const fake = () => ({
    tools: [],
    call: vi.fn(),
    close: vi.fn(async () => {}),
  });

  test("returns the result and closes the connection", async () => {
    const mcp = fake();
    expect(
      await withMcp(
        async () => mcp,
        async () => 7,
      ),
    ).toBe(7);
    expect(mcp.close).toHaveBeenCalledOnce();
  });

  test("closes the connection when the work throws, and keeps its error", async () => {
    const mcp = fake();
    mcp.close.mockRejectedValue(new Error("close failed"));
    const work = withMcp(
      async () => mcp,
      async () => {
        throw new Error("work failed");
      },
    );
    await expect(work).rejects.toThrow("work failed");
    expect(mcp.close).toHaveBeenCalledOnce();
  });
});
