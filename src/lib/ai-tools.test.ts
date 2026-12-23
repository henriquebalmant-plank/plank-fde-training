import { describe, expect, test } from "vitest";
import { z } from "zod";

import { chatTools } from "./ai-tools";
import { tool } from "./tool";
import { MAX_RESULT_CHARS } from "./tools";

describe("chatTools", () => {
  const echo = tool({
    name: "echo",
    description: "Repeats the text.",
    input: z.object({ text: z.string() }),
    async run({ text }) {
      if (text === "fail") throw new Error("no echo here");
      return text;
    },
  });
  const options = { toolCallId: "1", messages: [], context: {} };

  test("keeps the registry's name, description and schema", () => {
    const tools = chatTools([echo]);
    expect(Object.keys(tools)).toEqual(["echo"]);
    expect(tools.echo.description).toBe(echo.description);
    expect(tools.echo.inputSchema).toBe(echo.input);
  });

  test("runs the tool, capping a long result", async () => {
    const { execute } = chatTools([echo]).echo;
    expect(await execute?.({ text: "hi" }, options)).toBe("hi");
    const long = "x".repeat(MAX_RESULT_CHARS + 1);
    expect(await execute?.({ text: long }, options)).toContain("[cut at");
  });

  test("throws the tool's own message when it fails", async () => {
    const { execute } = chatTools([echo]).echo;
    await expect(execute?.({ text: "fail" }, options)).rejects.toThrow(
      "echo failed: no echo here",
    );
  });
});
