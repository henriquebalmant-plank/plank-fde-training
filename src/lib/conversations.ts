import type { UIMessage } from "ai";

/**
 * The chat page's conversations, kept in this browser's localStorage. Shaped
 * for useSyncExternalStore: subscribe, getConversations as the snapshot and
 * getServerConversations as the server snapshot.
 */

export type Conversation = { id: string; title: string; messages: UIMessage[] };

const STORAGE_KEY = "workbot.conversations";
const MAX_TITLE_LENGTH = 60;
const NONE: Conversation[] = [];

const listeners = new Set<() => void>();
let cachedRaw: string | null = null;
let cached: Conversation[] = NONE;

/** Calls the listener after a save in this tab or a change in another one. */
export function subscribe(listener: () => void): () => void {
  const onStorage = (event: StorageEvent) => {
    // The key is null when the other tab cleared all of localStorage.
    if (event.key === STORAGE_KEY || event.key === null) listener();
  };
  listeners.add(listener);
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", onStorage);
  };
}

/**
 * The stored conversations, latest first. Returns the same array while the
 * stored string is unchanged; a new one each call would make
 * useSyncExternalStore re-render forever.
 */
export function getConversations(): Conversation[] {
  const raw = readRaw();
  if (raw !== cachedRaw) {
    cachedRaw = raw;
    cached = parse(raw);
  }
  return cached;
}

/** Constant, so the server's render and the browser's first one agree. */
export function getServerConversations(): Conversation[] {
  return NONE;
}

export function saveConversations(conversations: Conversation[]): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(conversations));
  } catch {
    // Storage is full or blocked. The open chat keeps working from its own
    // state; it just isn't in the list after a reload.
    return;
  }
  for (const listener of listeners) listener();
}

/**
 * The list with this conversation's messages replaced and moved to the front.
 * A new conversation is titled from its first question; the title then stays.
 */
export function upsert(
  conversations: Conversation[],
  id: string,
  messages: UIMessage[],
): Conversation[] {
  const existing = conversations.find((item) => item.id === id);
  return [
    { id, title: existing?.title ?? titleFrom(messages), messages },
    ...conversations.filter((item) => item.id !== id),
  ];
}

function titleFrom(messages: UIMessage[]): string {
  const question = messages.find((message) => message.role === "user");
  const text = (question?.parts ?? [])
    .map((part) => (part.type === "text" ? part.text : ""))
    .join(" ")
    .replace(/\s+/g, " ")
    .trim();
  if (!text) return "Untitled conversation";
  // By code point, so the cut never splits an emoji.
  const characters = Array.from(text);
  return characters.length > MAX_TITLE_LENGTH
    ? `${characters
        .slice(0, MAX_TITLE_LENGTH - 1)
        .join("")
        .trimEnd()}…`
    : text;
}

function readRaw(): string | null {
  try {
    return localStorage.getItem(STORAGE_KEY);
  } catch {
    return null; // Storage is blocked.
  }
}

function parse(raw: string | null): Conversation[] {
  if (raw === null) return NONE;
  try {
    const value: unknown = JSON.parse(raw);
    return Array.isArray(value) ? value.filter(isConversation) : NONE;
  } catch {
    return NONE;
  }
}

// Checks the fields the page reads, so a foreign value can't crash it.
function isConversation(value: unknown): value is Conversation {
  return (
    isRecord(value) &&
    typeof value.id === "string" &&
    typeof value.title === "string" &&
    Array.isArray(value.messages) &&
    value.messages.every(
      (message) =>
        isRecord(message) &&
        typeof message.id === "string" &&
        typeof message.role === "string" &&
        Array.isArray(message.parts),
    )
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}
