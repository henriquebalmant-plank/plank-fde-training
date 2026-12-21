import type { UIMessage } from "ai";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import {
  getConversations,
  getServerConversations,
  saveConversations,
  subscribe,
  upsert,
  type Conversation,
} from "@/lib/conversations";

const KEY = "workbot.conversations";

function message(role: "user" | "assistant", text: string): UIMessage {
  return { id: `${role}-${text}`, role, parts: [{ type: "text", text }] };
}

function conversation(id: string): Conversation {
  return { id, title: `Title ${id}`, messages: [message("user", id)] };
}

let stored: Map<string, string>;
let browserWindow: EventTarget;

beforeEach(() => {
  stored = new Map();
  browserWindow = new EventTarget();
  vi.stubGlobal("window", browserWindow);
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => stored.get(key) ?? null,
    setItem: (key: string, value: string) => void stored.set(key, value),
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

function storageEvent(key: string | null) {
  return Object.assign(new Event("storage"), { key });
}

describe("getConversations", () => {
  test("reads back what was saved", () => {
    saveConversations([conversation("a")]);
    expect(getConversations()).toEqual([conversation("a")]);
  });

  test("keeps the same reference until the stored string changes", () => {
    saveConversations([conversation("a")]);
    const first = getConversations();
    expect(getConversations()).toBe(first);

    saveConversations([conversation("a")]);
    expect(getConversations()).toBe(first);

    saveConversations([conversation("b")]);
    expect(getConversations()).not.toBe(first);
  });

  test("is a stable empty list when nothing is stored", () => {
    expect(getConversations()).toEqual([]);
    expect(getConversations()).toBe(getConversations());
  });

  test.each(["{not json", "null", "42", '{"id":"a"}', '["a", null, {}]'])(
    "reads %s as an empty list",
    (raw) => {
      stored.set(KEY, raw);
      expect(getConversations()).toEqual([]);
      expect(getConversations()).toBe(getConversations());
    },
  );

  test("drops only the malformed conversations", () => {
    const badMessage = { id: "b", title: "B", messages: [{ role: "user" }] };
    stored.set(KEY, JSON.stringify([badMessage, conversation("a")]));
    expect(getConversations()).toEqual([conversation("a")]);
  });

  test("is empty when storage is blocked", () => {
    vi.stubGlobal("localStorage", {
      getItem: () => {
        throw new Error("SecurityError");
      },
    });
    expect(getConversations()).toEqual([]);
  });
});

test("getServerConversations returns one constant empty list", () => {
  expect(getServerConversations()).toEqual([]);
  expect(getServerConversations()).toBe(getServerConversations());
});

test("a failed write does not throw and keeps the stored list", () => {
  saveConversations([conversation("a")]);
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => stored.get(key) ?? null,
    setItem: () => {
      throw new Error("QuotaExceededError");
    },
  });

  expect(() => saveConversations([conversation("b")])).not.toThrow();
  expect(getConversations()).toEqual([conversation("a")]);
});

describe("subscribe", () => {
  test("notifies on saves and on this key's storage events, until unsubscribed", () => {
    const listener = vi.fn();
    const unsubscribe = subscribe(listener);

    saveConversations([conversation("a")]);
    expect(listener).toHaveBeenCalledTimes(1);
    browserWindow.dispatchEvent(storageEvent(KEY));
    expect(listener).toHaveBeenCalledTimes(2);
    browserWindow.dispatchEvent(storageEvent(null));
    expect(listener).toHaveBeenCalledTimes(3);
    browserWindow.dispatchEvent(storageEvent("another-key"));
    expect(listener).toHaveBeenCalledTimes(3);

    unsubscribe();
    saveConversations([conversation("b")]);
    browserWindow.dispatchEvent(storageEvent(KEY));
    expect(listener).toHaveBeenCalledTimes(3);
  });
});

describe("upsert", () => {
  test("adds a new conversation at the front, titled from its first question", () => {
    const messages = [
      message("user", "How many\n  miles?"),
      message("assistant", "642"),
      message("user", "And in km?"),
    ];
    const before = [conversation("a")];

    expect(upsert(before, "b", messages)).toEqual([
      { id: "b", title: "How many miles?", messages },
      conversation("a"),
    ]);
    expect(before).toEqual([conversation("a")]);
  });

  test("moves an existing conversation to the front and keeps its title", () => {
    const messages = [message("user", "Something else")];
    expect(
      upsert([conversation("a"), conversation("b")], "b", messages),
    ).toEqual([{ id: "b", title: "Title b", messages }, conversation("a")]);
  });

  test("shortens a long title without splitting an emoji", () => {
    const [{ title }] = upsert([], "a", [message("user", "🚗".repeat(80))]);
    expect(title).toBe(`${"🚗".repeat(59)}…`);
  });

  test("falls back when the question has no text", () => {
    const [{ title }] = upsert([], "a", [{ id: "1", role: "user", parts: [] }]);
    expect(title).toBe("Untitled conversation");
  });
});
