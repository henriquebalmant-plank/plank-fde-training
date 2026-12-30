"use client";

import Link from "next/link";
import {
  useEffect,
  useReducer,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { cn } from "cn";

import { Button } from "@/components/ui/button";
import {
  PRIORITY_LABELS,
  STATUS_LABELS,
  type TeamLabels,
  type WorkRequest,
} from "@/lib/request-model";
import type { VoiceReply } from "@/lib/voice";
import {
  next,
  type Turn,
  type Voice,
  type VoiceEvent,
} from "@/lib/voice-model";

/** Speech to text. A hosted service such as Deepgram can fill it later. */
export type Listener = {
  /** Calls `on` with the latest words, and whether they are final. */
  start(on: (text: string, final: boolean) => void): void;
  stop(): void;
};

/** Text to speech. A hosted service such as Cartesia can fill it later. */
export type Speaker = {
  /** Resolves when the line ends, however it ends. */
  speak(text: string): Promise<void>;
  stop(): void;
};

// TypeScript's DOM types leave the recognizer out: this is the part used here.
type Recognition = {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((event: { results: SpeechRecognitionResultList }) => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  onend: (() => void) | null;
  start(): void;
  abort(): void;
};

const LANG = "en-US";

/** Longest turn /api/voice takes, in characters. */
const MAX_TURN_LENGTH = 2000;

/** Errors that restarting can't fix, unlike a stretch of silence. */
const FATAL = new Set([
  "not-allowed",
  "service-not-allowed",
  "audio-capture",
  "language-not-supported",
  "network",
]);

function recognizer(): (new () => Recognition) | undefined {
  const scope = globalThis as {
    SpeechRecognition?: new () => Recognition;
    webkitSpeechRecognition?: new () => Recognition;
  };
  return scope.SpeechRecognition ?? scope.webkitSpeechRecognition;
}

/** The browser's recognizer. `onUnavailable` fires when it can't go on. */
export function webSpeechListener(onUnavailable?: () => void): Listener {
  let stop = () => {};
  return {
    start(on) {
      stop();
      const Recognizer = recognizer();
      if (!Recognizer) {
        onUnavailable?.();
        return;
      }
      const recognition = new Recognizer();
      let live = true;
      let startedAt = 0;
      let restart: ReturnType<typeof setTimeout> | undefined;

      function begin() {
        startedAt = Date.now();
        recognition.start();
      }
      stop = () => {
        live = false;
        clearTimeout(restart);
        recognition.abort();
      };

      recognition.lang = LANG;
      recognition.continuous = true;
      recognition.interimResults = true;
      recognition.onresult = ({ results }) => {
        const latest = results[results.length - 1];
        if (live && latest) on(latest[0].transcript, latest.isFinal);
      };
      recognition.onerror = ({ error }) => {
        if (!live || !FATAL.has(error)) return;
        live = false;
        onUnavailable?.();
      };
      // Chrome ends a continuous recognition on its own after a while. One
      // that ended at once would do it again, so that restart waits.
      recognition.onend = () => {
        if (!live) return;
        if (Date.now() - startedAt >= 1000) begin();
        else restart = setTimeout(begin, 1000);
      };
      begin();
    },
    stop() {
      stop();
    },
  };
}

/** Longer than any voice takes to say the text. */
function speakingLimit(text: string) {
  return 3000 + text.length * 100;
}

/** The browser's synthesizer. */
export function webSpeechSpeaker(): Speaker {
  let finish = () => {};
  function stop() {
    speechSynthesis.cancel();
    finish();
  }
  return {
    speak(text) {
      stop();
      return new Promise((resolve) => {
        const utterance = new SpeechSynthesisUtterance(text);
        // Chrome sometimes fires neither end nor error.
        const timer = setTimeout(stop, speakingLimit(text));
        finish = () => {
          clearTimeout(timer);
          resolve();
        };
        utterance.lang = LANG;
        utterance.onend = finish;
        utterance.onerror = finish;
        speechSynthesis.speak(utterance);
      });
    },
    stop,
  };
}

/** The call, and how it ended once WorkBot has what it needs. */
export type Call = { voice: Voice; done: boolean; request?: WorkRequest };

type CallEvent =
  Exclude<VoiceEvent, { type: "reply" }> | { type: "reply"; reply: VoiceReply };

export const NO_CALL: Call = {
  voice: { state: "idle", turns: [], interim: "" },
  done: false,
};

/** The voice reducer, plus the end of the call. */
export function nextCall(call: Call, event: CallEvent): Call {
  const { voice } = call;
  if (event.type === "reply") {
    const { say, done, request } = event.reply;
    const replied = next(voice, { type: "reply", text: say });
    return replied === voice ? call : { voice: replied, done, request };
  }
  if (event.type === "start") {
    return voice.state === "idle"
      ? { voice: next(voice, event), done: false }
      : call;
  }
  // The request is filed, so the call ends once the filing line is spoken or
  // cut off. Another turn would file a second request.
  if (call.done && (event.type === "spoken" || event.type === "heard")) {
    if (event.type === "heard" && !event.text.trim()) return call;
    return { ...call, voice: next(voice, { type: "stop" }) };
  }
  // A cut-in can arrive whole, with no interim words before it.
  const ready =
    event.type === "heard" && event.final && voice.state === "speaking"
      ? next(voice, { ...event, final: false })
      : voice;
  return { ...call, voice: next(ready, event) };
}

async function askAssistant(
  turns: Turn[],
  signal: AbortSignal,
): Promise<VoiceReply> {
  const response = await fetch("/api/voice", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ turns }),
    signal: AbortSignal.any([signal, AbortSignal.timeout(70_000)]),
  });
  if (!response.ok) throw new Error(`/api/voice answered ${response.status}`);
  return response.json();
}

const canSpeak = () =>
  Boolean(recognizer()) &&
  "speechSynthesis" in window &&
  Boolean(navigator.mediaDevices);
const subscribe = () => () => {};

type CallerProps = {
  /** What the assistant calls itself. */
  assistant: string;
  teamLabels: TeamLabels;
};

/** A call with WorkBot, spoken, or typed when the browser can't listen. */
export function VoiceLine(props: CallerProps) {
  const [call, dispatch] = useReducer(nextCall, NO_CALL);
  const [stream, setStream] = useState<MediaStream | null>(null);
  const [asking, setAsking] = useState(false);
  const [refused, setRefused] = useState(false);
  const [failed, setFailed] = useState(false);
  const mounted = useRef(false);
  // The server can't know, so the page starts as if the browser can.
  const supported = useSyncExternalStore(subscribe, canSpeak, () => true);

  const { state, turns } = call.voice;
  const typing = refused || !supported;
  const active = state !== "idle";

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  // The microphone is on only while a call is.
  useEffect(() => {
    if (!stream || !active || typing) return;
    const listener = webSpeechListener(() => setRefused(true));
    listener.start((text, final) => dispatch({ type: "heard", text, final }));
    return () => {
      listener.stop();
      release(stream);
    };
  }, [stream, active, typing]);

  useEffect(() => {
    if (state !== "thinking") return;
    const controller = new AbortController();
    askAssistant(turns, controller.signal).then(
      (reply) => {
        if (!controller.signal.aborted) dispatch({ type: "reply", reply });
      },
      () => {
        if (controller.signal.aborted) return;
        // Asking again could file twice, so the caller decides.
        setFailed(true);
        dispatch({ type: "stop" });
      },
    );
    return () => controller.abort();
  }, [state, turns]);

  useEffect(() => {
    if (state !== "speaking") return;
    let current = true;
    const speaker = typing ? null : webSpeechSpeaker();
    const line = turns.at(-1)?.text ?? "";
    void Promise.resolve(speaker?.speak(line)).then(() => {
      // Cancelling resolves too, by when the call has moved on.
      if (current) dispatch({ type: "spoken" });
    });
    return () => {
      current = false;
      speaker?.stop();
    };
  }, [state, turns, typing]);

  async function start() {
    setFailed(false);
    if (!typing) {
      setAsking(true);
      try {
        const microphone = await navigator.mediaDevices.getUserMedia({
          audio: true,
        });
        if (!mounted.current) return release(microphone);
        setStream(microphone);
      } catch {
        setRefused(true);
        return;
      } finally {
        setAsking(false);
      }
    }
    dispatch({ type: "start" });
  }

  function say(text: string) {
    setFailed(false);
    // Ignored during a call: the first typed line starts one.
    dispatch({ type: "start" });
    dispatch({ type: "heard", text, final: true });
  }

  return (
    <CallView
      {...props}
      call={call}
      typing={typing}
      asking={asking}
      failed={failed}
      stream={active ? stream : null}
      onStart={() => void start()}
      onStop={() => dispatch({ type: "stop" })}
      onSay={say}
    />
  );
}

function release(stream: MediaStream) {
  for (const track of stream.getTracks()) track.stop();
}

const PILL: Record<Voice["state"], string> = {
  idle: "Ready",
  listening: "Listening",
  thinking: "Thinking",
  speaking: "Speaking",
};

/** What the call looks like. Takes everything as props, so tests can draw it. */
export function CallView({
  call: { voice, request },
  typing,
  asking,
  failed,
  stream,
  onStart,
  onStop,
  onSay,
  assistant,
  teamLabels,
}: CallerProps & {
  call: Call;
  typing: boolean;
  /** Waiting for the person to allow the microphone. */
  asking: boolean;
  failed: boolean;
  stream: MediaStream | null;
  onStart: () => void;
  onStop: () => void;
  onSay: (text: string) => void;
}) {
  const { state, turns, interim } = voice;
  const active = state !== "idle";
  const ended = !active && turns.length > 0;
  const end = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (turns.length > 0) end.current?.scrollIntoView({ block: "nearest" });
  }, [turns, interim, request]);

  return (
    <div className="flex flex-col gap-6 text-[15px] leading-[1.55]">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex flex-col gap-1">
          <h1 className="text-2xl leading-[1.3] font-semibold">
            Call {assistant}
          </h1>
          <p className="text-muted-foreground">
            Say what happened. {assistant} files the request.
          </p>
        </div>
        {/* A typed call starts with its first line. */}
        {(!typing || ended) && (
          <Button
            variant={active ? "outline" : "default"}
            className="h-11 rounded-[10px] px-[18px] text-[15px]"
            disabled={asking}
            onClick={active ? onStop : onStart}
          >
            {active ? "End the call" : "Start the call"}
          </Button>
        )}
      </div>

      <div className="flex flex-col gap-3">
        {/* One region for both kinds of call: a screen reader may miss one
            that arrives with its words already in it. */}
        <div role="status" className="flex flex-col gap-3">
          {typing && (
            <p className="rounded-[10px] border px-3.5 py-3 text-sm">
              The microphone isn’t available. Type instead.
            </p>
          )}
          {(!typing || ended) && (
            <Pill active={active}>{ended ? "Call ended" : PILL[state]}</Pill>
          )}
        </div>
        {!typing && <Waveform stream={stream} />}
      </div>

      {(turns.length > 0 || interim) && (
        <section
          aria-label="Transcript"
          // A spoken call is already heard; a typed one is read out.
          aria-live={typing ? "polite" : "off"}
          className="flex flex-col gap-3"
        >
          {turns.map(({ who, text }, index) => (
            <p
              key={index}
              className={cn(
                "max-w-[80%] rounded-2xl px-4 py-2.5 wrap-anywhere",
                who === "caller"
                  ? "self-end rounded-br-[4px] bg-chat-accent/10"
                  : "self-start rounded-bl-[4px] bg-muted",
              )}
            >
              <span className="sr-only">
                {who === "caller" ? "You: " : `${assistant}: `}
              </span>
              {text}
            </p>
          ))}
          {interim && (
            <p className="max-w-[80%] self-end rounded-2xl rounded-br-[4px] border px-4 py-2.5 wrap-anywhere text-muted-foreground italic">
              {interim}…
            </p>
          )}
        </section>
      )}

      {typing && state === "thinking" && (
        <div role="status">
          <Pill active>{PILL.thinking}</Pill>
        </div>
      )}

      {failed && (
        <p
          role="alert"
          className="rounded-[10px] border border-chat-danger-border px-3.5 py-3 text-sm"
        >
          {assistant} couldn’t answer, so the call ended. Start it again.
        </p>
      )}

      {request && (
        <Link
          href={`/requests/${request.id}`}
          className="flex flex-wrap items-center justify-between gap-3 rounded-[14px] border px-[18px] py-4 outline-none hover:bg-muted/50 focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
        >
          <span className="flex min-w-0 flex-col gap-1">
            <span className="font-semibold wrap-anywhere">{request.title}</span>
            <span className="text-sm text-muted-foreground">
              {teamLabels[request.team]} · {PRIORITY_LABELS[request.priority]} ·{" "}
              {STATUS_LABELS[request.status]}
            </span>
          </span>
          <span className="font-medium text-chat-accent">View request</span>
        </Link>
      )}

      {typing && !ended && (
        <TypedLine disabled={state === "thinking"} onSay={onSay} />
      )}
      <div ref={end} />
    </div>
  );
}

function Pill({
  active,
  children,
}: {
  active: boolean;
  children: React.ReactNode;
}) {
  return (
    <div>
      <span
        className={cn(
          "inline-flex items-center gap-2 rounded-full px-3 py-[5px] text-sm font-medium",
          active
            ? "bg-chat-accent/10 text-chat-accent"
            : "bg-muted text-muted-foreground",
        )}
      >
        <span aria-hidden className="size-2 rounded-full bg-current" />
        {children}
      </span>
    </div>
  );
}

function TypedLine({
  disabled,
  onSay,
}: {
  disabled: boolean;
  onSay: (text: string) => void;
}) {
  const [draft, setDraft] = useState("");
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        const text = draft.trim();
        if (!text || disabled) return;
        setDraft("");
        onSay(text);
      }}
      className="flex gap-2 rounded-[14px] border border-ring p-1.5 focus-within:ring-3 focus-within:ring-ring/50"
    >
      <input
        aria-label="Your reply"
        placeholder="Type your reply"
        autoComplete="off"
        maxLength={MAX_TURN_LENGTH}
        value={draft}
        onChange={(event) => setDraft(event.target.value)}
        className="h-11 min-w-0 flex-1 bg-transparent px-2.5 text-base outline-none placeholder:text-muted-foreground"
      />
      <Button
        type="submit"
        disabled={disabled}
        className="h-11 rounded-[10px] bg-chat-accent px-4 text-[15px] text-white hover:bg-chat-accent/90"
      >
        Send
      </Button>
    </form>
  );
}

const BARS = 36;
/** Bar heights in pixels, inside a box 104 pixels high. */
const QUIET = 6;
const LOUD = 80;

/** Bars that follow the microphone, or a flat line while it is off. */
function Waveform({ stream }: { stream: MediaStream | null }) {
  const bars = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!stream) return;
    // The bars stay still for people who ask for less motion.
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const context = new AudioContext();
    const analyser = context.createAnalyser();
    analyser.fftSize = 2048;
    const source = context.createMediaStreamSource(stream);
    source.connect(analyser);
    const samples = new Uint8Array(analyser.fftSize);
    const width = Math.floor(samples.length / BARS);
    let frame = requestAnimationFrame(function draw() {
      analyser.getByteTimeDomainData(samples);
      for (const [index, bar] of [
        ...(bars.current?.children ?? []),
      ].entries()) {
        // Samples are centred on 128. Speech rarely fills the range, so the
        // loudest one in each slice is scaled up.
        let peak = 0;
        for (let i = index * width; i < (index + 1) * width; i++) {
          peak = Math.max(peak, Math.abs(samples[i] - 128) / 128);
        }
        const height = QUIET + Math.min(1, peak * 3) * (LOUD - QUIET);
        (bar as HTMLElement).style.height = `${height}px`;
      }
      frame = requestAnimationFrame(draw);
    });
    return () => {
      cancelAnimationFrame(frame);
      source.disconnect();
      void context.close();
    };
  }, [stream]);

  return (
    <div
      ref={bars}
      role="img"
      aria-label={stream ? "Microphone level" : "Microphone off"}
      className="flex h-26 items-center justify-center gap-[clamp(2px,0.6vw,5px)] overflow-hidden rounded-[14px] border"
    >
      {stream ? (
        Array.from({ length: BARS }, (_, index) => (
          <span
            key={index}
            style={{ height: QUIET }}
            className="w-[5px] flex-none rounded-[3px] bg-chat-accent"
          />
        ))
      ) : (
        <span className="h-[3px] w-3/5 rounded-[3px] bg-border" />
      )}
    </div>
  );
}
