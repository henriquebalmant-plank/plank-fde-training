import { GATE } from "./evals-view";

const WIDTH = 200;
const HEIGHT = 56;
const EDGE = 6;

/**
 * A task's last means as a line, oldest first, with the gate dashed. The scale
 * goes from 0.5 to 1, so that tiles compare, and lower only for a lower mean.
 */
export function Sparkline({
  label,
  means,
}: {
  label: string;
  means: readonly number[];
}) {
  const low = Math.min(0.5, ...means);
  const y = (mean: number) =>
    round(HEIGHT - EDGE - ((mean - low) / (1 - low)) * (HEIGHT - 2 * EDGE));
  // A single run stands at the end, where the last one always is.
  const x = (index: number) =>
    round(
      WIDTH -
        8 -
        ((means.length - 1 - index) * (WIDTH - 14)) /
          Math.max(1, means.length - 1),
    );
  const count = means.length === 1 ? "1 run" : `last ${means.length} runs`;
  const values = means.map((mean) => mean.toFixed(2)).join(", ");
  return (
    <svg
      viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
      preserveAspectRatio="xMinYMid meet"
      role="img"
      aria-label={`${label}, ${count}: ${values}. The gate is ${GATE.toFixed(2)}.`}
      className="h-14 w-full max-w-[200px]"
    >
      <line
        x1="0"
        x2={WIDTH}
        y1={y(GATE)}
        y2={y(GATE)}
        strokeWidth="1.5"
        strokeDasharray="6 4"
        className="stroke-muted-foreground"
      />
      <polyline
        points={means.map((mean, index) => `${x(index)},${y(mean)}`).join(" ")}
        fill="none"
        strokeWidth="2"
        strokeLinejoin="round"
        strokeLinecap="round"
        className="stroke-chat-accent"
      />
      <circle
        cx={x(means.length - 1)}
        cy={y(means[means.length - 1])}
        r="5"
        strokeWidth="2"
        className="fill-chat-accent stroke-background"
      />
    </svg>
  );
}

const round = (value: number) => Math.round(value * 10) / 10;
