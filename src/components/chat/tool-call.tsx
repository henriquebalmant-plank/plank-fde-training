import { getToolName, type DynamicToolUIPart, type ToolUIPart } from "ai";
import { Check, ChevronDown, Minus, X } from "lucide-react";

import { cn } from "@/lib/utils";

export type ToolPart = ToolUIPart | DynamicToolUIPart;

type ToolText = {
  running: string;
  done: string;
  failed: string;
  stopped: string;
  /** The input field worth showing on its own. */
  field?: string;
};

/**
 * Keyed by the names in the tool registry (src/lib/tools.ts). web_search and
 * save_note are for conversations saved when the web chat still had them.
 */
const TOOLS: Record<string, ToolText> = {
  find: {
    running: "Searching the knowledge base…",
    done: "Searched the knowledge base",
    failed: "Couldn’t search the knowledge base",
    stopped: "Stopped searching",
    field: "query",
  },
  ls: {
    running: "Browsing the knowledge base…",
    done: "Browsed the knowledge base",
    failed: "Couldn’t browse the knowledge base",
    stopped: "Stopped browsing",
    field: "path",
  },
  cat: {
    running: "Reading document…",
    done: "Read a document",
    failed: "Couldn’t read the document",
    stopped: "Stopped reading",
    field: "path",
  },
  grep: {
    running: "Searching the documents’ text…",
    done: "Searched the documents’ text",
    failed: "Couldn’t search the documents’ text",
    stopped: "Stopped searching",
    field: "pattern",
  },
  calculator: {
    running: "Calculating…",
    done: "Calculated",
    failed: "Couldn’t calculate",
    stopped: "Stopped calculating",
    field: "expression",
  },
  read_url: {
    running: "Reading page…",
    done: "Read a page",
    failed: "Couldn’t read the page",
    stopped: "Stopped reading",
    field: "url",
  },
  web_search: {
    running: "Searching the web…",
    done: "Searched the web",
    failed: "Couldn’t search the web",
    stopped: "Stopped searching",
    field: "query",
  },
  save_note: {
    running: "Saving note…",
    done: "Saved a note",
    failed: "Couldn’t save the note",
    stopped: "Stopped saving",
    field: "text",
  },
};

function toolText(name: string): ToolText {
  return Object.hasOwn(TOOLS, name)
    ? TOOLS[name]
    : {
        running: `Running ${name}…`,
        done: `Ran ${name}`,
        failed: `${name} failed`,
        stopped: `Stopped ${name}`,
      };
}

/** Text as it is, anything else as JSON, and "" for nothing. */
function format(value: unknown): string {
  if (typeof value === "string") return value;
  return value === undefined ? "" : JSON.stringify(value, null, 2);
}

function formatInput(input: unknown, field?: string): string {
  if (field && typeof input === "object" && input !== null) {
    const value = (input as Record<string, unknown>)[field];
    // While the input streams in, the field may not be there yet.
    if (value === undefined && Object.keys(input).length === 0) return "";
    if (typeof value === "string") return value;
  }
  return format(input);
}

/** True while the tool still has to produce an output or an error. */
export function isRunning(part: ToolPart): boolean {
  return !["output-available", "output-error", "output-denied"].includes(
    part.state,
  );
}

/**
 * One tool call: a row that says what the tool is doing and opens to its input
 * and its result or error. `active` is false once the reply has ended, so a
 * call cut off by Stop doesn't look as if it were still running.
 */
export function ToolCall({
  part,
  active = true,
}: {
  part: ToolPart;
  active?: boolean;
}) {
  const name = getToolName(part);
  const text = toolText(name);
  const running = isRunning(part);
  const failed =
    part.state === "output-error" || part.state === "output-denied";
  const input = formatInput(part.input, text.field);

  let label = text.done;
  if (failed) label = text.failed;
  else if (running) label = active ? text.running : text.stopped;

  return (
    <details
      // Open where the detail is short and useful: a calculation or a failure.
      // React only sets this when it changes, so the reader's toggle holds.
      open={failed || name === "calculator"}
      className={cn(
        "group overflow-hidden rounded-[10px] border text-[13px] leading-normal",
        failed && "border-chat-danger-border",
      )}
    >
      <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 rounded-[10px] px-3 outline-none focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:ring-inset [&::-webkit-details-marker]:hidden">
        <StateIcon running={running} active={active} failed={failed} />
        <span
          className={cn("shrink-0 font-medium", failed && "text-chat-danger")}
        >
          {label}
        </span>
        <span className="min-w-0 flex-1 truncate text-muted-foreground">
          <span className="group-open:hidden">
            {input.replace(/^https?:\/\//, "")}
          </span>
        </span>
        <ChevronDown
          aria-hidden
          className="size-4 shrink-0 text-muted-foreground"
        />
      </summary>
      <div
        className={cn(
          "flex flex-col gap-1.5 border-t bg-sidebar px-3 pt-2.5 pb-3",
          failed && "border-chat-danger-border",
        )}
      >
        <Row label="Input" value={input} />
        {part.state === "output-available" && (
          <Row label="Result" value={format(part.output)} />
        )}
        {part.state === "output-error" && (
          <Row label="Error" value={part.errorText} />
        )}
      </div>
    </details>
  );
}

function StateIcon({
  running,
  active,
  failed,
}: {
  running: boolean;
  active: boolean;
  failed: boolean;
}) {
  if (failed) {
    return <X aria-hidden className="size-4 shrink-0 text-chat-danger" />;
  }
  if (!running) {
    return <Check aria-hidden className="size-4 shrink-0 text-chat-accent" />;
  }
  if (!active) {
    return (
      <Minus aria-hidden className="size-4 shrink-0 text-muted-foreground" />
    );
  }
  return (
    <span
      aria-hidden
      className="m-1 size-2 shrink-0 rounded-full bg-chat-accent motion-safe:animate-pulse"
    />
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="grid grid-cols-[56px_minmax(0,1fr)] gap-3">
      <span className="text-muted-foreground">{label}</span>
      <span className="max-h-60 overflow-y-auto font-mono wrap-anywhere whitespace-pre-wrap">
        {value}
      </span>
    </div>
  );
}
