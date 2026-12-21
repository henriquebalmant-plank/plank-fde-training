import { isToolUIPart, type UIMessage } from "ai";
import { memo } from "react";

import { Markdown } from "./markdown";
import { ToolCall } from "./tool-call";

/**
 * One message: a bubble for the user, Markdown and tool calls for WorkBot.
 * `active` is true while this message is still being written. Memoized because
 * a streaming reply re-renders the list many times a second, and only the last
 * message changes.
 */
export const Message = memo(function Message({
  message,
  active = false,
}: {
  message: UIMessage;
  active?: boolean;
}) {
  if (message.role === "user") {
    return (
      <div className="max-w-[80%] self-end rounded-2xl rounded-br-[4px] bg-chat-accent/10 px-4 py-2.5 text-[15px] leading-[1.55] wrap-anywhere whitespace-pre-wrap">
        {message.parts.map((part) => (part.type === "text" ? part.text : ""))}
      </div>
    );
  }

  return message.parts.map((part, index) => {
    if (part.type === "text") {
      // A model can open a text part and write nothing in it.
      return part.text.trim() ? (
        <Markdown key={index}>{part.text}</Markdown>
      ) : null;
    }
    if (isToolUIPart(part)) {
      return <ToolCall key={part.toolCallId} part={part} active={active} />;
    }
    return null;
  });
});
