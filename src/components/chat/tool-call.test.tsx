import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test } from "vitest";

import { ToolCall, type ToolPart } from "@/components/chat/tool-call";

const render = (part: ToolPart, active?: boolean) =>
  renderToStaticMarkup(<ToolCall part={part} active={active} />);

const call = { type: "tool-calculator", toolCallId: "call-1" } as const;
const input = { expression: "214 * 3 * 0.725" };

describe("ToolCall", () => {
  test("input-streaming: says it is running, before any input", () => {
    const html = render({ ...call, state: "input-streaming", input: {} });

    expect(html).toContain("Calculating…");
    expect(html).not.toContain("{}");
    expect(html).not.toContain("Result");
  });

  test("input-available: shows the input while it runs", () => {
    const html = render({ ...call, state: "input-available", input });

    expect(html).toContain("Calculating…");
    expect(html).toContain("214 * 3 * 0.725");
    expect(html).not.toContain("Result");
  });

  test("output-available: shows the input and the result", () => {
    const html = render({
      ...call,
      state: "output-available",
      input,
      output: "465.45",
    });

    expect(html).toContain("Calculated");
    expect(html).toContain("214 * 3 * 0.725");
    expect(html).toContain("Result");
    expect(html).toContain("465.45");
  });

  test("output-error: shows what failed and the error, opened", () => {
    const html = render({
      type: "tool-read_url",
      toolCallId: "call-2",
      state: "output-error",
      input: { url: "https://example.com/travel" },
      errorText: "read_url failed: 404 Not Found",
    });

    expect(html).toContain("Couldn’t read the page");
    expect(html).toContain("read_url failed: 404 Not Found");
    expect(html).toMatch(/<details[^>]* open/);
  });

  test("a call the reader stopped no longer says it is running", () => {
    const html = render({ ...call, state: "input-available", input }, false);

    expect(html).toContain("Stopped calculating");
    expect(html).not.toContain("Calculating…");
  });

  test.each([
    ["find", { query: "refunds" }, "Searching the knowledge base…"],
    ["ls", { path: "policies" }, "Browsing the knowledge base…"],
    ["cat", { path: "policies/refunds" }, "Reading document…"],
    ["grep", { pattern: "refunds" }, "Searching the documents’ text…"],
  ])("%s says what it is doing, and its input", (name, input, label) => {
    const html = render({
      type: `tool-${name}`,
      toolCallId: "call-4",
      state: "input-available",
      input,
    });

    expect(html).toContain(label);
    expect(html).toContain(Object.values(input)[0]);
    expect(html).not.toContain("{");
  });

  test("a tool without its own labels shows its name and its input as JSON", () => {
    const html = render({
      type: "tool-find_policy",
      toolCallId: "call-3",
      state: "input-available",
      input: { team: "it" },
    });

    expect(html).toContain("Running find_policy…");
    expect(html).toContain("&quot;team&quot;: &quot;it&quot;");
  });
});
