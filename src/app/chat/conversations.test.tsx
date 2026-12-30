import { renderToStaticMarkup } from "react-dom/server";
import { expect, test, vi } from "vitest";

import { Conversations } from "./conversations";

// An already settled promise, which use() reads without suspending.
vi.mock("next/cache", () => ({
  io: () => Object.assign(Promise.resolve(), { status: "fulfilled" }),
}));
vi.mock("@/components/chat/chat", () => ({
  Chat: ({ id }: { id: string }) => <div data-chat-id={id} />,
}));
vi.mock("@/lib/conversations", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/conversations")>()),
  getServerConversations: () => [
    { id: "a", title: "Mileage for 3 client days", messages: [] },
    { id: "b", title: "Laptop for a new starter", messages: [] },
  ],
}));

test("opens on a new conversation and lists the stored ones", () => {
  const html = renderToStaticMarkup(<Conversations assistant="WorkBot" />);

  const id = /data-chat-id="([^"]+)"/.exec(html)?.[1];
  expect(id).toMatch(/^[0-9a-f-]{36}$/);
  expect(html).toMatch(/<h1[^>]*>New conversation<\/h1>/);
  expect(html).toContain("New chat");
  // Each stored conversation is in the phone's select and in the sidebar.
  expect(html).toMatch(/<option[^>]*value="a"[^>]*>Mileage for 3 client days/);
  expect(html).toMatch(/<span[^>]*>Mileage for 3 client days<\/span>/);
  expect(html).toMatch(/<span[^>]*>Laptop for a new starter<\/span>/);
  // The new one isn't stored yet, so no sidebar entry is current.
  expect(html).not.toContain("aria-current");
});
