import { DefaultChatTransport } from "ai";
import { expect, test } from "vitest";

import { failureText } from "./failure";

/** The error useChat gets when /api/chat answers with this response. */
async function errorFrom(response: Response): Promise<Error> {
  const transport = new DefaultChatTransport({ fetch: async () => response });
  try {
    await transport.sendMessages({
      chatId: "c1",
      messages: [],
      trigger: "submit-message",
      messageId: undefined,
      abortSignal: undefined,
    });
  } catch (error) {
    return error as Error;
  }
  throw new Error("The transport accepted the response.");
}

test("the route's message when the chat's rate limit refuses", async () => {
  const error = await errorFrom(
    Response.json({ error: "Too many messages, wait." }, { status: 429 }),
  );
  expect(failureText(error)).toBe("Too many messages, wait.");
});

test("a readable message for a 429 that isn't the route's", async () => {
  const error = await errorFrom(new Response("<html>", { status: 429 }));
  expect(failureText(error)).toMatch(/^Too many messages/);
});

test("the route's sentence when no model can be reached", () => {
  const sentence =
    "WorkBot cannot reach its model right now. Try again in a minute.";
  expect(failureText(new Error(sentence))).toBe(sentence);
});

test("the usual message for any other failure", async () => {
  const error = await errorFrom(
    Response.json({ error: "Invalid id" }, { status: 400 }),
  );
  expect(failureText(error)).toBe("The reply didn’t finish.");
  expect(failureText(new Error("network"))).toBe("The reply didn’t finish.");
  expect(failureText(undefined)).toBe("The reply didn’t finish.");
});
