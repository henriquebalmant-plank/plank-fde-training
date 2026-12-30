import { beforeAll, describe, expect, test, vi } from "vitest";

import AssistantPage from "@/app/admin/assistant/page";
import type { ChatProps } from "@/components/chat/chat";
import { renderPage, signInAs } from "@/lib/fixtures/signed-in";

const chat = vi.hoisted(() => vi.fn<(props: ChatProps) => null>(() => null));

vi.mock("@/components/chat/chat", () => ({ Chat: chat }));
vi.mock("next/headers", async () => {
  const fixture = await import("@/lib/fixtures/signed-in");
  return fixture.nextHeaders;
});

describe("AssistantPage", () => {
  beforeAll(async () => {
    await signInAs("viewer");
  });

  test("gives Chat its own conversation id and saves nothing", async () => {
    const { html } = await renderPage(<AssistantPage />);

    expect(html).toContain("Assistant</h1>");
    expect(chat).toHaveBeenCalledOnce();
    expect(chat.mock.calls[0][0]).toEqual({
      id: "admin-assistant",
      assistant: "WorkBot",
    });
  });
});
