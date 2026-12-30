import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, test, vi } from "vitest";

import type { WorkRequest } from "@/lib/request-model";
import { TEAM_LABELS } from "@/lib/teams";

import {
  type Call,
  CallView,
  NO_CALL,
  nextCall,
  VoiceLine,
  webSpeechListener,
  webSpeechSpeaker,
} from "./voice-line";

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const REQUEST: WorkRequest = {
  id: "7d8a3a52-8f7e-4c36-9d3b-0a4f6a1f2b11",
  title: "Label printer at station 4 prints blank labels",
  details: "Every label comes out blank.",
  team: "operations",
  priority: "high",
  status: "open",
  createdAt: "2026-12-22T17:00:00.000Z",
};

const heard = (text: string, final = true) =>
  ({ type: "heard", text, final }) as const;

const CALLER = { assistant: "WorkBot", teamLabels: TEAM_LABELS };

/** A call where WorkBot has just asked its question. */
const ASKED = [
  { type: "start" } as const,
  heard("The printer is broken."),
  {
    type: "reply",
    reply: { say: "Which station is it at?", done: false },
  } as const,
].reduce(nextCall, NO_CALL);

const FILED = [
  heard("Station 4."),
  {
    type: "reply",
    reply: {
      say: "I filed this with Operations.",
      done: true,
      request: REQUEST,
    },
  } as const,
].reduce(nextCall, ASKED);

describe("nextCall", () => {
  test("takes a cut-in that arrives whole as the caller's turn", () => {
    expect(ASKED.voice.state).toBe("speaking");
    expect(FILED.voice.turns.map(({ text }) => text)).toEqual([
      "The printer is broken.",
      "Which station is it at?",
      "Station 4.",
      "I filed this with Operations.",
    ]);
  });

  test("ends the call after the filing line, spoken or cut off", () => {
    const spoken = nextCall(FILED, { type: "spoken" });

    expect(FILED.voice.state).toBe("speaking");
    expect(spoken.voice.state).toBe("idle");
    expect(spoken.request).toBe(REQUEST);
    // Listening again would file a second request.
    expect(nextCall(FILED, heard("Thanks", false))).toEqual(spoken);
    expect(nextCall(FILED, heard("Thanks"))).toEqual(spoken);
  });

  test("starts the next call without the last one's request", () => {
    const ended = nextCall(FILED, { type: "spoken" });

    expect(nextCall(ended, { type: "start" })).toEqual({
      voice: { state: "listening", turns: [], interim: "" },
      done: false,
    });
  });
});

describe("webSpeechListener", () => {
  class FakeRecognition {
    static last: FakeRecognition;
    onresult?: (event: unknown) => void;
    onerror?: (event: { error: string }) => void;
    onend?: () => void;
    start = vi.fn();
    abort = vi.fn();
    constructor() {
      FakeRecognition.last = this;
    }
  }

  function listen() {
    vi.useFakeTimers();
    vi.stubGlobal("webkitSpeechRecognition", FakeRecognition);
    const on = vi.fn();
    const onUnavailable = vi.fn();
    const listener = webSpeechListener(onUnavailable);
    listener.start(on);
    return { listener, on, onUnavailable, recognition: FakeRecognition.last };
  }

  test("passes on the latest result and whether it is final", () => {
    const { on, recognition } = listen();
    const result = (transcript: string, isFinal: boolean) =>
      Object.assign([{ transcript }], { isFinal });

    recognition.onresult?.({
      results: [result("hello", true), result("the prin", false)],
    });

    expect(recognition).toMatchObject({
      continuous: true,
      interimResults: true,
    });
    expect(on.mock.calls).toEqual([["the prin", false]]);
  });

  test("restarts when Chrome ends it, until the call stops", () => {
    const { listener, recognition } = listen();

    vi.advanceTimersByTime(60_000);
    recognition.onend?.();
    expect(recognition.start).toHaveBeenCalledTimes(2);

    // One that ends at once waits, so it can't spin.
    recognition.onend?.();
    expect(recognition.start).toHaveBeenCalledTimes(2);
    vi.advanceTimersByTime(1000);
    expect(recognition.start).toHaveBeenCalledTimes(3);

    listener.stop();
    recognition.onend?.();
    vi.advanceTimersByTime(60_000);
    expect(recognition.abort).toHaveBeenCalled();
    expect(recognition.start).toHaveBeenCalledTimes(3);
  });

  test("gives up when the microphone is refused, not on silence", () => {
    const { onUnavailable, recognition } = listen();

    recognition.onerror?.({ error: "no-speech" });
    expect(onUnavailable).not.toHaveBeenCalled();

    recognition.onerror?.({ error: "not-allowed" });
    recognition.onend?.();
    vi.advanceTimersByTime(60_000);
    expect(onUnavailable).toHaveBeenCalledTimes(1);
    expect(recognition.start).toHaveBeenCalledTimes(1);
  });
});

describe("webSpeechSpeaker", () => {
  function voice() {
    vi.useFakeTimers();
    const speak =
      vi.fn<(utterance: { onend(): void; onerror(): void }) => void>();
    const cancel = vi.fn();
    vi.stubGlobal("speechSynthesis", { speak, cancel });
    vi.stubGlobal("SpeechSynthesisUtterance", class {});
    return { speaker: webSpeechSpeaker(), speak, cancel };
  }

  test.each(["onend", "onerror"] as const)("resolves on %s", async (event) => {
    const { speaker, speak } = voice();

    const said = speaker.speak("Which station?");
    speak.mock.calls[0][0][event]();

    await expect(said).resolves.toBeUndefined();
    expect(vi.getTimerCount()).toBe(0);
  });

  test("resolves on a timer sized to the text when Chrome fires neither", async () => {
    const { speaker } = voice();
    const done = vi.fn();

    void speaker.speak("x".repeat(100)).then(done);
    await vi.advanceTimersByTimeAsync(12_999);
    expect(done).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(done).toHaveBeenCalled();
  });

  test("stops at once", async () => {
    const { speaker, cancel } = voice();

    const said = speaker.speak("Which station?");
    cancel.mockClear();
    speaker.stop();

    expect(cancel).toHaveBeenCalled();
    await expect(said).resolves.toBeUndefined();
  });
});

describe("VoiceLine", () => {
  test("offers to start a call", () => {
    const html = renderToStaticMarkup(<VoiceLine {...CALLER} />);

    expect(html).toContain("Start the call</button>");
    expect(html).toContain("Ready");
    expect(html).toContain('aria-label="Microphone off"');
    expect(html).not.toContain("<form");
  });

  function view(call: Call, typing = false) {
    return renderToStaticMarkup(
      <CallView
        {...CALLER}
        call={call}
        typing={typing}
        asking={false}
        failed={false}
        stream={null}
        onStart={() => {}}
        onStop={() => {}}
        onSay={() => {}}
      />,
    );
  }

  test("shows the caller's words so far in italics", () => {
    const html = view(nextCall(ASKED, heard("station", false)));

    expect(html).toContain("Listening");
    expect(html).toContain("End the call</button>");
    expect(html).toMatch(/italic">station…/);
  });

  test("links to the filed request when the call has ended", () => {
    const html = view(nextCall(FILED, { type: "spoken" }));

    expect(html).toContain("Call ended");
    expect(html).toContain(`href="/requests/${REQUEST.id}"`);
    expect(html).toContain(REQUEST.title);
    expect(html).toContain("Operations · High · Open");
  });

  test("takes typed lines without a microphone, until the call ends", () => {
    expect(view(NO_CALL, true)).toContain("Type instead.");
    expect(view(NO_CALL, true)).toContain('aria-label="Your reply"');
    expect(view(NO_CALL, true)).toContain('maxLength="2000"');
    expect(view(NO_CALL, true)).not.toContain("Start the call");
    expect(view(nextCall(FILED, { type: "spoken" }), true)).not.toContain(
      "<form",
    );
  });

  test("says a typed call has ended", () => {
    const html = view(nextCall(FILED, { type: "spoken" }), true);

    expect(html).toContain("Call ended");
    expect(html).toContain("Start the call</button>");
  });

  test("announces that the microphone isn't available", () => {
    expect(view(NO_CALL, true)).toMatch(
      /role="status"[^>]*>(?:(?!<\/div>).)*Type instead\./,
    );
  });

  test("doesn't say so while a typed call is on", () => {
    expect(view(ASKED, true)).not.toContain("Call ended");
  });
});
