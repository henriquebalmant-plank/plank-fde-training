import { describe, expect, test } from "vitest";

import { formatLength, parseTimeline } from "./recording-model";

test.each([
  [0, "0:00"],
  [9.4, "0:09"],
  [42, "0:42"],
  [59.7, "0:59"],
  [725, "12:05"],
])("formatLength(%s) is %s", (seconds, length) => {
  expect(formatLength(seconds)).toBe(length);
});

describe("parseTimeline", () => {
  test("splits each line into its time span and text", () => {
    expect(
      parseTimeline("0:00-0:12: A printer.\n\n0:12–0:26: A new roll: labels."),
    ).toEqual([
      { span: "0:00–0:12", text: "A printer." },
      { span: "0:12–0:26", text: "A new roll: labels." },
    ]);
  });

  test("ignores list and bold marks, and accepts a single time", () => {
    expect(
      parseTimeline("- **0:00 - 0:04**: A desk.\n* 0:04 — The door opens."),
    ).toEqual([
      { span: "0:00–0:04", text: "A desk." },
      { span: "0:04", text: "The door opens." },
    ]);
  });

  test("needs no colon after the span", () => {
    expect(parseTimeline("0:00-0:04 The door opens.")).toEqual([
      { span: "0:00–0:04", text: "The door opens." },
    ]);
  });

  test("reads times over an hour", () => {
    expect(parseTimeline("1:00:05-1:00:20: Long")).toEqual([
      { span: "1:00:05–1:00:20", text: "Long" },
    ]);
  });

  test("reads a span in brackets", () => {
    expect(parseTimeline("[0:00-0:04] A desk.")).toEqual([
      { span: "0:00–0:04", text: "A desk." },
    ]);
  });

  test("reads a span with each time in brackets", () => {
    expect(parseTimeline("[0:00] - [0:04]: A desk.")).toEqual([
      { span: "0:00–0:04", text: "A desk." },
    ]);
  });

  test("keeps a span without text as it is", () => {
    expect(parseTimeline("0:00-0:02")).toEqual([{ text: "0:00-0:02" }]);
    expect(parseTimeline("[0:00] - [0:04]")).toEqual([
      { text: "[0:00] - [0:04]" },
    ]);
  });

  test("keeps a line without a time", () => {
    expect(parseTimeline("Nothing moves.")).toEqual([
      { text: "Nothing moves." },
    ]);
  });
});
