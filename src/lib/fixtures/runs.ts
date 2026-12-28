import type { Run } from "../scoreboard";

/** A recorded run of the chat suite, with these changes. */
export const run = (changes: Partial<Run> = {}): Run => ({
  at: "2026-12-30T18:12:00.000Z",
  commit: "a41f0c2d9e",
  task: "chat",
  route: "anthropic/small",
  smoke: false,
  cases: 35,
  runs: 2,
  mean: 0.93,
  deviation: 0.17,
  hardFailures: [],
  dollars: 0.312,
  ...changes,
});
