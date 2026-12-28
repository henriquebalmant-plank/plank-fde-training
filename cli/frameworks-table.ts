// The results table of `pnpm frameworks`, apart from the script so tests can
// load it. docs/frameworks.md keeps this table and the scoreboard page reads
// it, so its format is fixed.
import type { RunResult } from "../src/lib/frameworks/researcher";

export const FRAMEWORKS = ["langgraph", "claude", "openai"] as const;
export type Framework = (typeof FRAMEWORKS)[number];

/** One finished run. */
export type Run = {
  framework: Framework;
  topic: string;
  result: RunResult;
};

export const HEADER = [
  "| Framework | Topic | Seconds | Tool calls | Input tokens | Output tokens | Dollars | Findings |",
  "| --- | --- | --- | --- | --- | --- | --- | --- |",
].join("\n");

type Numbers = {
  ms: number;
  toolCalls: number;
  inputTokens: number;
  outputTokens: number;
  dollars: number;
  findings: number;
};

function numbersOf({ result }: Run): Numbers {
  const { ms, toolCalls, usage, dollars, findings } = result;
  return {
    ms,
    toolCalls,
    inputTokens: usage.inputTokens,
    outputTokens: usage.outputTokens,
    dollars,
    findings: findings.length,
  };
}

function line(framework: Framework, topic: string, n: Numbers): string {
  const cells = [
    framework,
    topic,
    (n.ms / 1000).toFixed(1),
    n.toolCalls,
    n.inputTokens,
    n.outputTokens,
    n.dollars.toFixed(4),
    n.findings,
  ];
  return `| ${cells.join(" | ")} |`;
}

/** The row of one run. */
export function row(run: Run): string {
  return line(run.framework, run.topic, numbersOf(run));
}

/**
 * One row per framework that finished a run, with the sums of its runs. It
 * adds the exact values, so a total can differ from the sum of rounded rows.
 */
export function totals(runs: Run[]): string[] {
  return FRAMEWORKS.flatMap((framework) => {
    const own = runs.filter((run) => run.framework === framework);
    if (own.length === 0) return [];
    const sum = own.map(numbersOf).reduce((a, b) => ({
      ms: a.ms + b.ms,
      toolCalls: a.toolCalls + b.toolCalls,
      inputTokens: a.inputTokens + b.inputTokens,
      outputTokens: a.outputTokens + b.outputTokens,
      dollars: a.dollars + b.dollars,
      findings: a.findings + b.findings,
    }));
    return [line(framework, "total", sum)];
  });
}
