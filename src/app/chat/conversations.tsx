"use client";

import { use, useState, useSyncExternalStore } from "react";
import type { UIMessage } from "ai";
import { PlusIcon } from "lucide-react";
import { io } from "next/cache";

import { Chat } from "@/components/chat/chat";
import { Button } from "@/components/ui/button";
import {
  NativeSelect,
  NativeSelectOption,
} from "@/components/ui/native-select";
import {
  getConversations,
  getServerConversations,
  saveConversations,
  subscribe,
  upsert,
} from "@/lib/conversations";
import { cn } from "@/lib/utils";

const NEW_TITLE = "New conversation";

/** The conversation list beside the open chat. Opens on a new conversation. */
export function Conversations({ assistant }: { assistant: string }) {
  // Stops the prerender here. Without it, the build would bake one random id
  // into the page and every visitor would share it.
  use(io());
  const [activeId, setActiveId] = useState(() => crypto.randomUUID() as string);
  const conversations = useSyncExternalStore(
    subscribe,
    getConversations,
    getServerConversations,
  );
  // Undefined until a new conversation is saved, when its first reply ends.
  const active = conversations.find((item) => item.id === activeId);

  const startNew = () => setActiveId(crypto.randomUUID());
  const save = (messages: UIMessage[]) =>
    // Reads the store again, so a save from another tab isn't overwritten.
    saveConversations(upsert(getConversations(), activeId, messages));

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-6 md:flex-row md:gap-10">
      <div className="flex gap-2 md:hidden">
        <NativeSelect
          aria-label="Conversation"
          className="w-full min-w-0 flex-1 [&_select]:h-11 [&_select]:text-base"
          value={activeId}
          onChange={(event) => setActiveId(event.target.value)}
        >
          {!active && (
            <NativeSelectOption value={activeId}>
              {NEW_TITLE}
            </NativeSelectOption>
          )}
          {conversations.map(({ id, title }) => (
            <NativeSelectOption key={id} value={id}>
              {title}
            </NativeSelectOption>
          ))}
        </NativeSelect>
        <NewChatButton onClick={startNew} />
      </div>

      <aside className="hidden w-54 shrink-0 flex-col gap-4 md:flex">
        <NewChatButton onClick={startNew} />
        {/* The padding keeps focus rings inside the scrolling box. */}
        <nav
          aria-label="Conversations"
          className="-m-1 min-h-0 overflow-y-auto p-1"
        >
          <ul className="flex flex-col gap-1">
            {conversations.map(({ id, title }) => (
              <li key={id}>
                <Button
                  variant="ghost"
                  aria-current={id === activeId ? "true" : undefined}
                  title={title}
                  onClick={() => setActiveId(id)}
                  className={cn(
                    "h-11 w-full justify-start px-3",
                    id === activeId
                      ? "bg-chat-accent/10 hover:bg-chat-accent/10"
                      : "font-normal",
                  )}
                >
                  <span className="truncate">{title}</span>
                </Button>
              </li>
            ))}
          </ul>
        </nav>
      </aside>

      <section className="flex min-h-0 min-w-0 flex-1 flex-col gap-6">
        {/* On phones the select already shows the title. */}
        <h1 className="sr-only text-xl font-semibold tracking-tight md:not-sr-only md:truncate">
          {active?.title ?? NEW_TITLE}
        </h1>
        <div className="min-h-0 flex-1">
          {/* The key remounts Chat, so one never holds two conversations. */}
          <Chat
            key={activeId}
            id={activeId}
            assistant={assistant}
            initialMessages={active?.messages}
            onMessages={save}
          />
        </div>
      </section>
    </div>
  );
}

function NewChatButton({ onClick }: { onClick: () => void }) {
  return (
    <Button variant="outline" onClick={onClick} className="h-11 px-3.5">
      <PlusIcon aria-hidden="true" />
      New chat
    </Button>
  );
}
