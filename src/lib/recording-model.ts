// What the browser and the server share about recordings: no database here.

/** The longest question the question box and its action accept. */
export const MAX_QUESTION = 500;

export type RecordingAnswer = { question: string; answer: string };

/** Seconds as m:ss, such as 0:42 or 12:05. */
export function formatLength(seconds: number): string {
  const whole = Math.floor(seconds);
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, "0")}`;
}

/** One line of a timeline. `span` is missing when the line has no time. */
export type TimelineEntry = { span?: string; text: string };

// "0:00-0:15: Text", "[1:00:05-1:00:20] Text" or "[0:00] - [0:04] Text", with
// any dash, and the list or bold marks a model adds. The times are matched apart
// from the text, so that a line with no text can't give up the end of its span
// to serve as one.
const TIMES =
  /^[-*\s]*\[?(\d+(?::\d{2}){1,2})(?:\]?\s*(?:[-–—]|to)\s*\[?(\d+(?::\d{2}){1,2}))?/;
const TEXT = /^[*\s]*\]?[*\s]*[:–—-]?[*\s]*(\S.*)$/;
/** What is left of a span alone: its closing marks. */
const MARKS_ONLY = /^[\]*:.–—\-\s]*$/;

/** Splits the timeline a model wrote, one time span per line, for the page. */
export function parseTimeline(summary: string): TimelineEntry[] {
  return summary
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line !== "")
    .map((line) => {
      const times = TIMES.exec(line);
      if (!times) return { text: line };
      const [matched, from, to] = times;
      const text = TEXT.exec(line.slice(matched.length))?.[1];
      if (!text || MARKS_ONLY.test(text)) return { text: line };
      return { span: to ? `${from}–${to}` : from, text };
    });
}
