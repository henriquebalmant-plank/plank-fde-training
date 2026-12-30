import { detectable } from "@/lib/eval";
import {
  margin,
  type FrameworkAverage,
  type Fleet,
  type Run,
} from "@/lib/scoreboard";

import { formatSpend } from "../traces/trace-view";

/** The mean under which a run fails: BAR in cli/eval.ts, for `--gate`. */
export const GATE = 0.7;

/** Runs in a tile's line. The table below it has them all. */
const LINE = 10;

const TASKS = [
  { task: "chat", label: "Chat" },
  { task: "extract", label: "Extraction" },
  { task: "triage", label: "Triage" },
  { task: "security", label: "Security" },
] as const;

/** What /admin/evals shows of one task, as text. */
export type TaskView = {
  task: string;
  label: string;
  score: string;
  margin: string;
  /** The last runs' means, oldest first. */
  means: number[];
  note: string;
  /** Whether the last run fails the gate. */
  failed: boolean;
  /** The newest first. */
  runs: {
    /** ISO, for <time>. */
    at: string;
    time: string;
    commit: string;
    route: string;
    answers: string;
    score: string;
    margin: string;
    failures: string[];
    spend: string;
  }[];
};

// UTC so the time doesn't depend on the server's time zone.
const clock = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  timeZone: "UTC",
});

const score = (value: number) => value.toFixed(2);

/** "$0.31"; a spend under a cent reads "<$0.01". */
function cents(dollars: number): string {
  if (dollars === 0) return "$0";
  return dollars < 0.01 ? "<$0.01" : `$${dollars.toFixed(2)}`;
}

/** The tasks that have full runs. Smoke runs have other cases, so other means. */
export function evalsView(runs: readonly Run[]): TaskView[] {
  return TASKS.flatMap(({ task, label }) => {
    const own = runs
      .filter((run) => run.task === task && !run.smoke)
      .sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
    if (own.length === 0) return [];
    const [last, ...earlier] = own;
    return [
      {
        task,
        label,
        score: score(last.mean),
        margin: `±${score(margin(last))}`,
        means: own
          .slice(0, LINE)
          .map(({ mean }) => mean)
          .reverse(),
        ...verdict(last, earlier),
        runs: own.map((run) => ({
          at: run.at,
          time: `${clock.format(new Date(run.at))} UTC`,
          commit: run.commit.slice(0, 7),
          route: run.route,
          answers: `${run.cases * run.runs} (${run.cases} × ${run.runs})`,
          score: score(run.mean),
          margin: `±${score(margin(run))}`,
          failures: run.hardFailures,
          spend: cents(run.dollars),
        })),
      },
    ];
  });
}

/**
 * What the last run says: a failed gate, or its change since the last run on
 * the same route. The rule for noise is the gate's, in cli/eval.ts.
 */
function verdict(
  last: Run,
  earlier: readonly Run[],
): { note: string; failed: boolean } {
  const hard = last.hardFailures.length;
  const failures = `${hard} hard failure${hard === 1 ? "" : "s"}`;
  if (last.mean < GATE) {
    const also = hard > 0 ? `, with ${failures}` : "";
    return { note: `Below the gate${also}.`, failed: true };
  }
  if (hard > 0) return { note: `Fails the gate: ${failures}.`, failed: true };
  const before = earlier.find(({ route }) => route === last.route);
  if (!before) {
    const where = earlier.length > 0 ? " on this route" : "";
    return { note: `The first run${where}.`, failed: false };
  }

  const noise = detectable(
    Math.max(last.deviation, before.deviation),
    Math.min(last.cases * last.runs, before.cases * before.runs),
  );
  const change = last.mean - before.mean;
  const size = score(Math.abs(change));
  if (size === "0.00") {
    return {
      note: `No change. Under ${score(noise)} is noise.`,
      failed: false,
    };
  }
  const moved = `${change > 0 ? "Up" : "Down"} ${size} on ${before === earlier[0] ? "the run before" : "this route's previous run"}`;
  return {
    note:
      Math.abs(change) > noise
        ? `${moved}, more than the ${score(noise)} that is noise.`
        : `${moved}. Under ${score(noise)} is noise.`,
    failed: false,
  };
}

export type FrameworkView = {
  name: string;
  time: string;
  toolCalls: string;
  spend: string;
};

export function frameworksView(
  averages: readonly FrameworkAverage[],
): FrameworkView[] {
  return averages.map(({ name, seconds, toolCalls, dollars }) => ({
    name,
    time: `${Math.round(seconds)} s`,
    toolCalls: String(Math.round(toolCalls)),
    // The averages differ by less than a tenth of a cent.
    spend: formatSpend(dollars, 4),
  }));
}

export function fleetView(fleet: Fleet): { label: string; value: string }[] {
  const { tasks, minutesToMerge } = fleet;
  return [
    { label: "Tasks merged", value: `${tasks.merged} of ${tasks.total}` },
    {
      label: "Merges per hour",
      value: fleet.mergesPerHour?.toFixed(1) ?? "n/a",
    },
    { label: "Reverts", value: String(fleet.reverts) },
    { label: "Typical time to merge", value: `${minutesToMerge.median} min` },
    { label: "Slowest 10%", value: `${minutesToMerge.p90} min` },
    { label: "Second attempts", value: String(fleet.secondSessions) },
  ];
}
