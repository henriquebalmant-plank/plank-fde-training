import { expect, test } from "vitest";

import { next, type Voice, type VoiceEvent } from "./voice-model";

const IDLE: Voice = { state: "idle", turns: [], interim: "" };

function play(voice: Voice, ...events: VoiceEvent[]) {
  return events.reduce(next, voice);
}

test("a full turn goes from listening to thinking, speaking and back", () => {
  const listening = play(
    IDLE,
    { type: "start" },
    { type: "heard", text: "the printer", final: false },
  );
  expect(listening).toEqual({
    state: "listening",
    turns: [],
    interim: "the printer",
  });

  const thinking = next(listening, {
    type: "heard",
    text: "the printer is jammed",
    final: true,
  });
  const caller = { who: "caller", text: "the printer is jammed" };
  expect(thinking).toEqual({ state: "thinking", turns: [caller], interim: "" });

  const speaking = next(thinking, { type: "reply", text: "Which floor?" });
  const turns = [caller, { who: "workbot", text: "Which floor?" }];
  expect(speaking).toEqual({ state: "speaking", turns, interim: "" });

  expect(next(speaking, { type: "spoken" })).toEqual({
    state: "listening",
    turns,
    interim: "",
  });
});

test("the caller cutting in stops WorkBot and starts listening", () => {
  const speaking: Voice = {
    state: "speaking",
    turns: [{ who: "workbot", text: "Which floor is it on?" }],
    interim: "",
  };

  const cutIn = next(speaking, { type: "heard", text: "third", final: false });

  expect(cutIn).toEqual({ ...speaking, state: "listening", interim: "third" });
  // The cut-off line finishing late changes nothing, and stopping clears it.
  expect(next(cutIn, { type: "spoken" })).toBe(cutIn);
  expect(next(cutIn, { type: "stop" })).toEqual({ ...speaking, state: "idle" });
});

test("events that don't fit the state are ignored", () => {
  const heard: VoiceEvent = { type: "heard", text: "hello", final: true };
  const thinking = play(IDLE, { type: "start" }, heard);
  const listening = next(IDLE, { type: "start" });

  expect(next(IDLE, heard)).toBe(IDLE);
  expect(next(IDLE, { type: "reply", text: "Too late." })).toBe(IDLE);
  expect(next(thinking, heard)).toBe(thinking);
  expect(next(thinking, { ...heard, final: false })).toBe(thinking);
  expect(next(thinking, { type: "start" })).toBe(thinking);
  expect(next(listening, { ...heard, text: " " })).toBe(listening);
});
