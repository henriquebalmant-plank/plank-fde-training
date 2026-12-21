import type { UIMessage } from "ai";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test } from "vitest";

import { Message } from "@/components/chat/message";

const render = (message: UIMessage) =>
  renderToStaticMarkup(<Message message={message} />);

describe("Message", () => {
  test("shows a user message as plain text", () => {
    const html = render({
      id: "1",
      role: "user",
      parts: [{ type: "text", text: "What is **2** * 3?" }],
    });

    expect(html).toContain("What is **2** * 3?");
    expect(html).not.toContain("<strong>");
  });

  test("shows an assistant's tool call, then its text as Markdown", () => {
    const html = render({
      id: "2",
      role: "assistant",
      parts: [
        { type: "step-start" },
        {
          type: "tool-calculator",
          toolCallId: "call-1",
          state: "output-available",
          input: { expression: "214 * 3" },
          output: "642",
        },
        { type: "text", text: "That is **642** miles." },
      ],
    });

    expect(html.match(/<details/g)).toHaveLength(1);
    expect(html).toContain("<strong>642</strong>");
    expect(html.indexOf("Calculated")).toBeLessThan(html.indexOf("<strong>"));
  });

  test("shows nothing for an empty text part", () => {
    const html = render({
      id: "3",
      role: "assistant",
      parts: [{ type: "text", text: "" }],
    });

    expect(html).toBe("");
  });
});
