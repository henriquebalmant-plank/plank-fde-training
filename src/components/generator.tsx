"use client";

import type { Spec } from "@json-render/core";
import { useUIStream } from "@json-render/react";
import { useRef, useState } from "react";

import { GeneratedUI } from "@/components/generated-ui";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { completePage } from "@/lib/page-end";
import type { TeamLabels } from "@/lib/request-model";

const EXAMPLES = [
  {
    label: "Operations dashboard",
    prompt:
      "An operations dashboard on the live requests: metrics for all, open, in progress and urgent requests, a bar chart of requests by team, a pie chart of requests by status, and a table of the latest requests.",
  },
  {
    label: "Request form",
    files: true,
    prompt:
      "An intake form that files a work request. Ask for the title, details, team and priority, with a button that submits it, and show whether it was filed.",
  },
  {
    label: "Timeline of requests",
    prompt:
      "A timeline of the latest requests, newest first, with each one's title, date, team and status.",
  },
];

type PageProps = {
  /** What the assistant calls itself. */
  assistant: string;
  teamLabels: TeamLabels;
  /** Whether the person may file requests, and so build a form that does. */
  canFile: boolean;
};

/** The longest prompt /api/generate accepts. */
const MAX_PROMPT = 2000;

/**
 * Describes a page, shows it as it streams, then edits it. "New page" remounts
 * the session: the hook's clear() leaves a running stream going, and its next
 * patch would bring the old page back, but unmounting aborts the request.
 */
export function Generator(props: PageProps) {
  const [session, setSession] = useState(0);
  return (
    <GeneratorSession
      key={session}
      {...props}
      autoFocus={session > 0}
      onNewPage={() => setSession(session + 1)}
    />
  );
}

function GeneratorSession({
  autoFocus,
  onNewPage,
  ...props
}: PageProps & {
  autoFocus: boolean;
  onNewPage: () => void;
}) {
  // The last page that finished. The hook's own spec holds a failed edit's
  // half-applied patches, so it is only shown while it streams.
  const [page, setPage] = useState<Spec | null>(null);
  const [prompt, setPrompt] = useState("");
  const [failed, setFailed] = useState(false);
  const { spec, isStreaming, send } = useUIStream({
    api: "/api/generate",
    onComplete: (result) => {
      const next = finishedPage(result, page);
      if (next) setPage(next);
      else setFailed(true);
    },
    onError: () => setFailed(true),
  });

  function generate(prompt: string) {
    setPrompt(prompt);
    setFailed(false);
    // A copy, because the hook applies patches to nested props in place.
    void send(
      prompt,
      page ? { previousSpec: structuredClone(page) } : undefined,
    );
  }

  return (
    <GeneratorView
      {...props}
      spec={isStreaming ? spec : page}
      editing={page !== null}
      streaming={isStreaming}
      failed={failed}
      autoFocus={autoFocus}
      onGenerate={generate}
      onRetry={() => generate(prompt)}
      onNewPage={onNewPage}
    />
  );
}

/**
 * The page a finished reply left, or null when it stopped halfway, left none or
 * changed nothing. A text stream carries no error events, so this is the only
 * sign that the model failed or answered with something other than patches.
 */
export function finishedPage(result: Spec, previous: Spec | null): Spec | null {
  const next = completePage(result);
  if (!next?.elements[next.root]) return null;
  if (previous && JSON.stringify(next) === JSON.stringify(previous)) {
    return null;
  }
  return next;
}

export type GeneratorViewProps = PageProps & {
  /** The page to show: the one streaming in, or the last that finished. */
  spec: Spec | null;
  /** True once a page has finished, so a description changes it. */
  editing: boolean;
  streaming: boolean;
  failed: boolean;
  autoFocus?: boolean;
  onGenerate: (prompt: string) => void;
  onRetry: () => void;
  onNewPage: () => void;
};

/** What the generator shows in each state. Holds only the draft. */
export function GeneratorView({
  assistant,
  teamLabels,
  canFile,
  spec,
  editing,
  streaming,
  failed,
  autoFocus,
  onGenerate,
  onRetry,
  onNewPage,
}: GeneratorViewProps) {
  const [draft, setDraft] = useState("");
  const textarea = useRef<HTMLTextAreaElement>(null);
  const started = editing || streaming;

  function generate(prompt: string) {
    const text = prompt.trim();
    if (!text || streaming) return;
    setDraft("");
    onGenerate(text);
    textarea.current?.focus();
  }

  function onKeyDown(event: React.KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key !== "Enter" || event.shiftKey) return;
    // Enter that picks an IME candidate doesn't submit. Safari ends the
    // composition before this event, and marks it with key code 229.
    if (event.nativeEvent.isComposing || event.keyCode === 229) return;
    event.preventDefault();
    generate(draft);
  }

  return (
    <>
      {!started && (
        <p className="mt-2.5 text-[15px] text-muted-foreground">
          Describe a page and {assistant} builds it from live requests.
        </p>
      )}

      <form
        onSubmit={(event) => {
          event.preventDefault();
          generate(draft);
        }}
        className="mt-6 flex flex-wrap items-end gap-2 rounded-[14px] border border-ring bg-background p-1.5 focus-within:ring-3 focus-within:ring-ring/50"
      >
        <Textarea
          ref={textarea}
          rows={1}
          autoFocus={autoFocus}
          maxLength={MAX_PROMPT}
          aria-label="Description"
          placeholder={
            started
              ? "Describe a change to this page"
              : "Show open requests by team"
          }
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={onKeyDown}
          className="max-h-48 min-h-11 w-auto min-w-0 flex-[1_1_220px] resize-none border-0 p-2.5 text-base focus-visible:ring-0 md:text-base dark:bg-transparent"
        />
        <div className="ml-auto flex gap-2">
          {started && (
            <Button
              variant="outline"
              className="h-11 rounded-[10px] px-3.5"
              onClick={onNewPage}
            >
              New page
            </Button>
          )}
          <Button
            type="submit"
            disabled={streaming}
            className="h-11 rounded-[10px] bg-chat-accent px-4.5 font-semibold text-white hover:bg-chat-accent/90"
          >
            {started ? "Update" : "Create page"}
          </Button>
        </div>
      </form>

      {!started && (
        <div className="mt-3 flex flex-wrap gap-2">
          {EXAMPLES.filter(({ files }) => canFile || !files).map(
            ({ label, prompt }) => (
              <Button
                key={label}
                variant="outline"
                className="h-11 rounded-[10px] px-3.5"
                onClick={() => generate(prompt)}
              >
                {label}
              </Button>
            ),
          )}
        </div>
      )}

      {failed && (
        <div
          role="alert"
          className="mt-6 flex flex-wrap items-center justify-between gap-3 rounded-[10px] border border-chat-danger-border py-1.5 pr-1.5 pl-3.5 text-sm"
        >
          <span>
            {editing ? "The page wasn’t updated." : "No page came back."}
          </span>
          <Button
            variant="outline"
            className="h-11 rounded-[10px] px-3.5"
            onClick={onRetry}
          >
            Try again
          </Button>
        </div>
      )}

      {/* Rendered in every state: a screen reader can miss a status region that
          arrives with its text. It is a section only once a page is started. */}
      <section
        aria-label={started ? "Generated page" : undefined}
        className={
          started ? "mt-6 flex flex-col gap-5 border-t pt-7" : undefined
        }
      >
        <div
          role="status"
          className={
            streaming
              ? "flex items-center gap-2.5 text-sm font-medium"
              : "sr-only"
          }
        >
          {streaming ? (
            <>
              <span className="size-2.5 rounded-full bg-chat-accent motion-safe:animate-pulse" />
              {editing ? "Updating the page" : "Building the page"}
            </>
          ) : (
            editing && !failed && "The page is ready."
          )}
        </div>
        {started && spec?.root && (
          <GeneratedUI
            teamLabels={teamLabels}
            spec={spec}
            streaming={streaming}
          />
        )}
      </section>
    </>
  );
}
