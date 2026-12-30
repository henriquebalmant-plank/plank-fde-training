// What /admin/evals reads from files: the recorded eval runs, the comparison
// of agent frameworks and the numbers of the last agent fleet. It imports
// neither `server-only` nor `next/*`, and uses relative imports, so a terminal
// script (cli/) can load it as plain Node.
import { readFile } from "node:fs/promises";
import path from "node:path";

import { z } from "zod";

import type { Run } from "./eval-suite";

export type { Run };

// eval-suite.ts has this schema for `pnpm eval`, but loading it here would put
// Playwright in the page. The type and a test keep the two the same.
const RunSchema: z.ZodType<Run> = z.strictObject({
  at: z.iso.datetime(),
  commit: z.string().min(1),
  task: z.enum(["chat", "extract", "triage", "security"]),
  route: z.string().min(1),
  smoke: z.boolean(),
  cases: z.int().positive(),
  runs: z.int().positive(),
  mean: z.number().min(0).max(1),
  deviation: z.number().nonnegative(),
  /** The ids of the cases that failed outright. */
  hardFailures: z.array(z.string()),
  /** The judge included. */
  dollars: z.number().nonnegative(),
});

/** The recorded runs, in the file's order. A bad line throws with its number. */
export function parseScoreboard(text: string): Run[] {
  return text.split("\n").flatMap((line, index) => {
    if (!line.trim()) return [];
    const where = `Line ${index + 1} of the scoreboard`;
    let value: unknown;
    try {
      value = JSON.parse(line);
    } catch {
      throw new Error(`${where} is not JSON`);
    }
    const run = RunSchema.safeParse(value);
    if (!run.success) {
      throw new Error(`${where} is not a run: ${z.prettifyError(run.error)}`);
    }
    return [run.data];
  });
}

/** Half the width of the mean's 95% interval. */
export function margin({ deviation, cases, runs }: Run): number {
  return (1.96 * deviation) / Math.sqrt(cases * runs);
}

export type FrameworkAverage = {
  name: string;
  questions: number;
  seconds: number;
  toolCalls: number;
  dollars: number;
};

// The ids that `pnpm frameworks` prints, and the names docs/frameworks.md uses.
const FRAMEWORKS: Record<string, string> = {
  langgraph: "LangGraph.js",
  claude: "Claude Agent SDK",
  openai: "OpenAI Agents SDK",
};

/** Each framework's averages, from the runs table in docs/frameworks.md. */
export function parseFrameworks(markdown: string): FrameworkAverage[] {
  const lines = markdown.split("\n").map((line) => line.trim());
  const cells = (line: string) =>
    line
      .split("|")
      .slice(1, -1)
      .map((cell) => cell.trim());
  const start = lines.findIndex(
    (line) => line.startsWith("|") && cells(line).includes("Topic"),
  );
  if (start === -1) {
    throw new Error("docs/frameworks.md has no table with a Topic column");
  }
  const header = cells(lines[start]);
  const rows: Record<string, string>[] = [];
  // The line after the header only separates it from the rows.
  for (const line of lines.slice(start + 2)) {
    if (!line.startsWith("|")) break;
    const row = cells(line);
    rows.push(Object.fromEntries(header.map((name, i) => [name, row[i]])));
  }
  // The rows called "total" are sums, not runs.
  const runs = rows.filter(({ Topic }) => Topic !== "total");
  return [...new Set(runs.map(({ Framework }) => Framework))].map((id) => {
    const own = runs.filter(({ Framework }) => Framework === id);
    const average = (column: string) => {
      const values = own.map((row) => Number(row[column] || NaN));
      if (values.some(Number.isNaN)) {
        throw new Error(`docs/frameworks.md: ${id} has no number in ${column}`);
      }
      return values.reduce((sum, value) => sum + value, 0) / values.length;
    };
    return {
      name: FRAMEWORKS[id] ?? id,
      questions: own.length,
      seconds: average("Seconds"),
      toolCalls: average("Tool calls"),
      dollars: average("Dollars"),
    };
  });
}

/** content/eval/fleet.json, as `node scripts/fleet.mjs report --json` writes it. */
export const FleetSchema = z.object({
  tasks: z.object({ merged: z.int(), total: z.int() }),
  /** Null when every merge happened at the same moment. */
  mergesPerHour: z.number().nullable(),
  reverts: z.int(),
  secondSessions: z.int(),
  /** From the brief to the merge. */
  minutesToMerge: z.object({ median: z.number(), p90: z.number() }),
});
export type Fleet = z.infer<typeof FleetSchema>;

export type Scoreboard = {
  runs: Run[];
  /** Null when the file doesn't exist. */
  frameworks: FrameworkAverage[] | null;
  fleet: Fleet | null;
};

/** Reads the 3 files. A missing one is no error; a broken one is. */
export async function readScoreboard(
  root = process.cwd(),
): Promise<Scoreboard> {
  const [runs, frameworks, fleet] = await Promise.all([
    readIfThere(path.join(root, "content", "eval", "scoreboard.jsonl")),
    readIfThere(path.join(root, "docs", "frameworks.md")),
    readIfThere(path.join(root, "content", "eval", "fleet.json")),
  ]);
  return {
    runs: parseScoreboard(runs ?? ""),
    frameworks: frameworks === null ? null : parseFrameworks(frameworks),
    fleet: fleet === null ? null : FleetSchema.parse(JSON.parse(fleet)),
  };
}

async function readIfThere(file: string): Promise<string | null> {
  try {
    return await readFile(file, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
}
