import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test, vi } from "vitest";

import AssistantPage from "@/app/admin/assistant/page";
import type { ChatProps } from "@/components/chat/chat";

const chat = vi.hoisted(() => vi.fn<(props: ChatProps) => null>(() => null));

vi.mock("@/components/chat/chat", () => ({ Chat: chat }));

describe("AssistantPage", () => {
  test("gives Chat its own conversation id and saves nothing", () => {
    const html = renderToStaticMarkup(<AssistantPage />);

    expect(html).toContain("Assistant</h1>");
    expect(chat).toHaveBeenCalledOnce();
    expect(chat.mock.calls[0][0]).toEqual({
      id: "admin-assistant",
      assistant: "WorkBot",
    });
  });
});
