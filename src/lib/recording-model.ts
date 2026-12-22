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

// "0:00-0:15: Text", with any dash, and the list or bold marks a model adds.
const LINE =
  /^[-*\s]*(\d+:\d{2})(?:\s*(?:[-–—]|to)\s*(\d+:\d{2}))?[*\s]*[:–—-]?[*\s]*(\S.*)$/;

/** Splits the timeline a model wrote, one time span per line, for the page. */
export function parseTimeline(summary: string): TimelineEntry[] {
  return summary
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line !== "")
    .map((line) => {
      const match = LINE.exec(line);
      if (!match) return { text: line };
      const [, from, to, text] = match;
      return { span: to ? `${from}–${to}` : from, text };
    });
}
