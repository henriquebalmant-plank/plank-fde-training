// The rules of a voice call, as a pure reducer. It holds no browser objects:
// the component owns the microphone, the recognizer and the synthesizer, and
// only turns what they do into events.

export type Turn = { who: "caller" | "workbot"; text: string };

export type Voice = {
  state: "idle" | "listening" | "thinking" | "speaking";
  turns: Turn[];
  /** The caller's words so far, before their final transcript. */
  interim: string;
};

export type VoiceEvent =
  | { type: "start" | "stop" | "spoken" }
  | { type: "heard"; text: string; final: boolean }
  | { type: "reply"; text: string };

/** The call after an event. An event the state has no use for changes nothing. */
export function next(voice: Voice, event: VoiceEvent): Voice {
  switch (event.type) {
    case "start":
      return voice.state === "idle"
        ? { state: "listening", turns: [], interim: "" }
        : voice;
    case "stop":
      return { ...voice, state: "idle", interim: "" };
    case "heard":
      return heard(voice, event.text.trim(), event.final);
    case "reply":
      // A reply that lands after the call stopped is dropped.
      return voice.state === "thinking"
        ? {
            ...voice,
            state: "speaking",
            turns: [...voice.turns, { who: "workbot", text: event.text }],
          }
        : voice;
    case "spoken":
      return voice.state === "speaking"
        ? { ...voice, state: "listening" }
        : voice;
  }
}

function heard(voice: Voice, text: string, final: boolean): Voice {
  // Silence is neither a turn nor an interruption.
  if (!text) return voice;
  // The interruption: the caller cut in, so WorkBot stops and listens.
  if (voice.state === "speaking") {
    return { ...voice, state: "listening", interim: text };
  }
  // While idle there is no call. While thinking, a second transcript would
  // start a second request in parallel.
  if (voice.state !== "listening") return voice;
  if (!final) return { ...voice, interim: text };
  return {
    state: "thinking",
    turns: [...voice.turns, { who: "caller", text }],
    interim: "",
  };
}
