"use client";

import { useChat } from "@ai-sdk/react";
import { isToolUIPart, type UIMessage } from "ai";
import { ArrowUp } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";

import { failureText } from "./failure";
import { Message } from "./message";
import { isRunning } from "./tool-call";

export type ChatProps = {
  id: string;
  /** What the assistant calls itself. */
  assistant: string;
  /** Default: none. Read only on mount. */
  initialMessages?: UIMessage[];
  /** Fires once when a reply ends, whether finished, stopped or failed; not per token and not on mount. */
  onMessages?: (messages: UIMessage[]) => void;
};

/** How close to the end, in pixels, still counts as reading the latest text. */
const BOTTOM_SLACK = 32;

/** One conversation with /api/chat. Fills its parent, which sets the height. */
export function Chat({
  id,
  assistant,
  initialMessages,
  onMessages,
}: ChatProps): React.ReactNode {
  const { messages, status, error, sendMessage, regenerate, stop } = useChat({
    id,
    messages: initialMessages,
    // Tokens arrive faster than Markdown is worth parsing again.
    throttle: 50,
    // Runs after status has settled. A failed reply counts too: skipping it
    // would lose the question on a reload.
    onFinish: ({ messages }) => onMessages?.(messages),
  });
  const [draft, setDraft] = useState("");
  const list = useRef<HTMLDivElement>(null);
  const textarea = useRef<HTMLTextAreaElement>(null);
  const following = useRef(true);
  const lastTop = useRef(0);

  const busy = status === "submitted" || status === "streaming";

  useEffect(() => {
    const element = list.current;
    if (element && following.current) element.scrollTop = element.scrollHeight;
  }, [messages, status]);

  function trackReader(event: React.UIEvent<HTMLDivElement>) {
    const { scrollTop, scrollHeight, clientHeight } = event.currentTarget;
    if (scrollHeight - scrollTop - clientHeight <= BOTTOM_SLACK) {
      following.current = true;
    } else if (scrollTop < lastTop.current) {
      // Only moving up counts: text that arrives between our own scroll and
      // its event also leaves the list short of the end.
      following.current = false;
    }
    lastTop.current = scrollTop;
  }

  function send() {
    const text = draft.trim();
    if (!text || busy) return;
    following.current = true;
    setDraft("");
    void sendMessage({ text });
    textarea.current?.focus();
  }

  function onKeyDown(event: React.KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key !== "Enter" || event.shiftKey) return;
    // Enter that picks an IME candidate isn't Send. Safari ends the
    // composition before this event, and marks it with key code 229.
    if (event.nativeEvent.isComposing || event.keyCode === 229) return;
    event.preventDefault();
    send();
  }

  return (
    <div className="flex h-full min-h-0 flex-col gap-4">
      <div
        ref={list}
        onScroll={trackReader}
        className="flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto *:shrink-0"
      >
        {messages.length === 0 && (
          <div className="m-auto px-4 text-center">
            <h2 className="text-lg font-semibold">
              Ask {assistant} a question
            </h2>
            <p className="mt-1 text-[15px] text-muted-foreground">
              It can calculate, read a web page and save a note.
            </p>
          </div>
        )}
        {messages.map((message, index) => (
          <Message
            key={message.id}
            message={message}
            active={busy && index === messages.length - 1}
          />
        ))}
        {busy && isWaiting(messages.at(-1)) && (
          <div
            role="status"
            aria-label={`${assistant} is replying`}
            className="flex h-5 items-center"
          >
            <span className="size-2.5 rounded-full bg-chat-accent motion-safe:animate-pulse" />
          </div>
        )}
        {status === "error" && (
          <div
            role="alert"
            className="flex items-center justify-between gap-3 rounded-[10px] border border-chat-danger-border py-1.5 pr-1.5 pl-3.5 text-sm"
          >
            <span>{failureText(error, assistant)}</span>
            <Button
              variant="outline"
              className="h-11 px-3.5"
              onClick={() => {
                following.current = true;
                void regenerate();
              }}
            >
              Try again
            </Button>
          </div>
        )}
      </div>

      <form
        onSubmit={(event) => {
          event.preventDefault();
          send();
        }}
        className="flex shrink-0 items-end gap-2 rounded-[14px] border border-ring bg-background p-1.5 focus-within:ring-3 focus-within:ring-ring/50"
      >
        <Textarea
          ref={textarea}
          rows={1}
          aria-label="Message"
          placeholder="Write a message"
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={onKeyDown}
          className="max-h-48 min-h-11 min-w-0 flex-1 resize-none border-0 p-2.5 text-base focus-visible:ring-0 md:text-base dark:bg-transparent"
        />
        {busy ? (
          <Button
            key="stop"
            variant="outline"
            className="h-11 rounded-[10px] px-4"
            onClick={() => {
              void stop();
              textarea.current?.focus();
            }}
          >
            Stop
          </Button>
        ) : (
          <Button
            key="send"
            type="submit"
            aria-label="Send"
            className="size-11 rounded-[10px] bg-chat-accent text-white hover:bg-chat-accent/90"
          >
            <ArrowUp aria-hidden className="size-5" />
          </Button>
        )}
      </form>
    </div>
  );
}

/** True while a reply is due and nothing on screen shows progress yet. */
function isWaiting(last: UIMessage | undefined): boolean {
  if (last?.role !== "assistant") return true;
  const part = last.parts.at(-1);
  if (part?.type === "text") return part.text.trim() === "";
  return !(part && isToolUIPart(part) && isRunning(part));
}
