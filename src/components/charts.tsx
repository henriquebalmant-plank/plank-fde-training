import { cn } from "cn";

// Charts drawn with SVG and CSS, with no chart library. They render on the
// server, print every value as text, and treat a missing list as empty, because
// a generated page can show a chart before its data arrives.

export type Point = { label: string; value: number };
export type Tone = "neutral" | "info" | "success" | "warning" | "danger";

type ChartProps = { title?: string | null; data?: Point[] };

type TimelineItem = {
  title: string;
  date: string;
  detail?: string | null;
  tone?: Tone | null;
};

// A fixed locale, so the server and the browser write the same text.
const exact = new Intl.NumberFormat("en-GB", { maximumFractionDigits: 2 });
const compact = new Intl.NumberFormat("en-GB", {
  notation: "compact",
  maximumFractionDigits: 1,
});

/** A number, or text that is one. Anything else is 0. */
function toNumber(value: unknown): number {
  // Number("") is 0 too, but blank text is as broken as any other.
  const number =
    typeof value === "string" && value.trim() ? Number(value) : value;
  return Number.isFinite(number) ? (number as number) : 0;
}

/**
 * The points to draw: no list is an empty one, a missing label is empty, and a
 * broken value is 0.
 */
function toPoints(data: Point[] | null | undefined): Point[] {
  return (data ?? []).map(({ label, value }) => ({
    label: label ?? "",
    value: toNumber(value),
  }));
}

/** The title and accessible name around a chart, or a line saying it's empty. */
function ChartFrame({
  title,
  kind,
  empty,
  children,
}: {
  title?: string | null;
  kind: string;
  empty: boolean;
  children: React.ReactNode;
}) {
  return (
    <figure
      aria-label={title ? `${title}, ${kind.toLowerCase()}` : kind}
      className="flex min-w-0 flex-col gap-4"
    >
      {title ? <h3 className="text-base font-semibold">{title}</h3> : null}
      {empty ? (
        <p className="text-sm text-muted-foreground">No data to show.</p>
      ) : (
        children
      )}
    </figure>
  );
}

export function BarChart({ title, data }: ChartProps) {
  const points = toPoints(data);
  const max = Math.max(0, ...points.map(({ value }) => value));

  return (
    <ChartFrame title={title} kind="Bar chart" empty={points.length === 0}>
      <ul className="grid grid-cols-[5.5rem_minmax(0,1fr)_minmax(1.5rem,auto)] gap-x-2.5 gap-y-3 text-sm sm:grid-cols-[6rem_minmax(0,1fr)_minmax(1.5rem,auto)]">
        {points.map(({ label, value }, index) => (
          <li
            key={index}
            className="col-span-3 grid grid-cols-subgrid items-center"
          >
            <span className="min-w-0 wrap-break-word">{label}</span>
            {/* A bar starts at zero, so a negative value has none. */}
            <span
              aria-hidden="true"
              className="h-5 rounded-r-[4px] bg-chart-1"
              style={{ width: `${percent(Math.max(0, value), max)}%` }}
            />
            <strong className="text-right font-semibold tabular-nums">
              {exact.format(value)}
            </strong>
          </li>
        ))}
      </ul>
    </ChartFrame>
  );
}

/**
 * Label every nth point, so labels don't run into each other on a phone: all of
 * up to 6 points, or 5 at most of a longer list.
 */
const labelStep = (count: number) => (count <= 6 ? 1 : Math.ceil(count / 5));

export function LineChart({ title, data }: ChartProps) {
  const points = toPoints(data);
  const values = points.map(({ value }) => value);
  const top = Math.max(0, ...values);
  const bottom = Math.min(0, ...values);
  const last = points.length - 1;
  const step = labelStep(points.length);

  /** Distance from the top of the plot, as a percentage. All zeros sit on the baseline. */
  const yOf = (value: number) =>
    top === bottom ? 100 : percent(top - value, top - bottom);

  const marks = points.map((point, index) => ({
    ...point,
    x: last === 0 ? 50 : percent(index, last),
    y: yOf(point.value),
    // Counted from the end, so the latest point always has its label.
    labelled: (last - index) % step === 0,
    text: labelPosition(index, last, step),
  }));

  return (
    <ChartFrame title={title} kind="Line chart" empty={points.length === 0}>
      <div
        role="img"
        aria-label={points
          .map(({ label, value }) => `${label} ${exact.format(value)}`)
          .join(", ")}
        className="pt-9"
      >
        {/* Only the line is SVG and stretches; text and dots are HTML, so they
            keep their size at any width. */}
        <div className="relative h-30">
          <div
            className="absolute inset-x-0 border-t"
            style={{ top: `${yOf(0)}%` }}
          />
          <div className="absolute inset-x-6 inset-y-0">
            <svg
              viewBox="0 0 100 100"
              preserveAspectRatio="none"
              className="absolute inset-0 size-full overflow-visible"
            >
              <path
                d={marks
                  .map(({ x, y }, index) => `${index ? "L" : "M"}${x} ${y}`)
                  .join(" ")}
                fill="none"
                stroke="var(--chart-1)"
                strokeWidth="3"
                strokeLinejoin="round"
                strokeLinecap="round"
                vectorEffect="non-scaling-stroke"
              />
            </svg>
            {marks.map(({ label, value, x, y, labelled, text }, index) => (
              <div key={index} title={`${label}: ${exact.format(value)}`}>
                <span
                  className={cn(
                    "absolute size-3 -translate-1/2 rounded-full bg-chart-1",
                    labelled && "border-2 border-card",
                    !labelled && "size-1.5",
                  )}
                  style={{ left: `${x}%`, top: `${y}%` }}
                />
                {labelled ? (
                  <span
                    className={cn(
                      "absolute -mt-2.5 -translate-y-full text-sm leading-none font-semibold whitespace-nowrap tabular-nums",
                      text.className,
                    )}
                    style={{ ...text.style, top: `${y}%` }}
                  >
                    {Math.abs(value) < 10_000
                      ? exact.format(value)
                      : compact.format(value)}
                  </span>
                ) : null}
              </div>
            ))}
          </div>
        </div>
        <div className="relative mx-6 mt-3 h-5 text-[13px] text-muted-foreground">
          {marks.map(({ label, labelled, text }, index) =>
            labelled ? (
              <span
                key={index}
                title={label}
                className={cn("absolute truncate", text.className)}
                style={text.style}
              >
                {label}
              </span>
            ) : null,
          )}
        </div>
      </div>
    </ChartFrame>
  );
}

/**
 * Places a point's text without leaving the chart. Text is centred on its point.
 * At either end, text wider than the 3rem margin grows inwards instead.
 */
function labelPosition(index: number, last: number, step: number) {
  if (last === 0) {
    return {
      className: "left-1/2 -translate-x-1/2 text-center",
      style: { maxWidth: "calc(100% + 3rem)" },
    };
  }
  const gap = percent(step, last);
  if (index === 0) {
    return {
      className: "-left-6 min-w-12 text-center",
      style: { maxWidth: `max(3rem, calc(${gap / 2}% + 1.25rem))` },
    };
  }
  if (index === last) {
    return {
      className: "-right-6 min-w-12 text-center",
      style: { maxWidth: `max(3rem, calc(${gap / 2}% + 1.25rem))` },
    };
  }
  return {
    className: "-translate-x-1/2 text-center",
    style: {
      left: `${percent(index, last)}%`,
      maxWidth: `calc(${gap}% - 0.25rem)`,
    },
  };
}

const SLICE_COLOURS = [
  "var(--chart-1)",
  "var(--chart-2)",
  "var(--chart-3)",
  "var(--chart-4)",
  "var(--chart-5)",
];

// A circle with this radius is 100 units round, so a slice's length is its
// percentage. A stroke as wide as the diameter fills the circle.
const RADIUS = 100 / (2 * Math.PI);

export function PieChart({ title, data }: ChartProps) {
  const points = toPoints(data);
  // A share can't be negative: such a value keeps its text but has no slice.
  const sizes = points.map(({ value }) => Math.max(0, value));
  const total = sizes.reduce((sum, size) => sum + size, 0);
  const slices = points.map((point, index) => ({
    ...point,
    // Past the fifth, slices share the last colour, grey.
    colour: SLICE_COLOURS[Math.min(index, SLICE_COLOURS.length - 1)],
    share: percent(sizes[index], total),
    start: percent(
      sizes.slice(0, index).reduce((sum, size) => sum + size, 0),
      total,
    ),
  }));
  const drawn = slices.filter(({ share }) => share > 0);

  return (
    <ChartFrame title={title} kind="Pie chart" empty={points.length === 0}>
      <div className="flex flex-wrap items-center gap-6">
        {/* The list beside it has the same values as text. */}
        <svg
          aria-hidden="true"
          viewBox="0 0 64 64"
          className="size-33 flex-none sm:size-42"
        >
          {drawn.length === 0 ? (
            <circle cx="32" cy="32" r="31.83" fill="var(--muted)" />
          ) : null}
          {drawn.map(({ colour, share, start }, index) => (
            <circle
              key={index}
              cx="32"
              cy="32"
              r={RADIUS}
              fill="none"
              stroke={colour}
              strokeWidth={2 * RADIUS}
              // One full slice has no dash, whose ends would leave a seam.
              strokeDasharray={
                share < 100 ? `${share} ${100 - share}` : undefined
              }
              // A dash starts at 3 o'clock; 25 moves the first to 12.
              strokeDashoffset={25 - start}
            />
          ))}
          {drawn.length > 1
            ? drawn.map(({ start }, index) => (
                <line
                  key={index}
                  x1="32"
                  y1="32"
                  x2="32"
                  y2="0"
                  stroke="var(--card)"
                  transform={`rotate(${start * 3.6} 32 32)`}
                />
              ))
            : null}
        </svg>
        <ul className="flex min-w-0 flex-[1_1_130px] flex-col gap-3 text-sm">
          {slices.map(({ label, value, colour }, index) => (
            <li
              key={index}
              className="grid grid-cols-[0.75rem_minmax(0,1fr)_auto] items-center gap-2.5"
            >
              <span
                aria-hidden="true"
                className="size-3 rounded-[3px]"
                style={{ background: colour }}
              />
              <span className="wrap-break-word">{label}</span>
              <strong className="font-semibold tabular-nums">
                {exact.format(value)}
              </strong>
            </li>
          ))}
        </ul>
      </div>
    </ChartFrame>
  );
}

const TONES: Record<Tone, { label: string | null; dot: string }> = {
  neutral: { label: null, dot: "bg-[#404040] dark:bg-neutral-400" },
  info: { label: "Info", dot: "bg-[#1a43b8] dark:bg-blue-400" },
  success: { label: "Success", dot: "bg-[#0b5c43] dark:bg-emerald-400" },
  warning: { label: "Warning", dot: "bg-[#7a4a00] dark:bg-amber-400" },
  danger: { label: "Danger", dot: "bg-[#a80006] dark:bg-red-400" },
};

export function Timeline({ items }: { items?: TimelineItem[] }) {
  if (!items?.length) {
    return <p className="text-sm text-muted-foreground">No events to show.</p>;
  }

  return (
    <ol>
      {items.map(({ title, date, detail, tone }, index) => {
        const { label, dot } = TONES[tone ?? "neutral"] ?? TONES.neutral;
        // With no detail, the tone's name shows, so its colour isn't alone.
        const note = detail || label;
        return (
          <li
            key={index}
            className="group grid grid-cols-[0.875rem_minmax(0,1fr)] gap-3.5"
          >
            <span aria-hidden="true" className="flex flex-col items-center">
              <span className={cn("mt-1.25 size-3 rounded-full", dot)} />
              <span className="w-0.5 flex-1 bg-border group-last:hidden" />
            </span>
            <div className="pb-5 wrap-break-word group-last:pb-0">
              <p className="text-[15px] font-medium">{title}</p>
              <p className="mt-0.5 text-sm text-muted-foreground">
                {note ? `${date} · ${note}` : date}
                {detail && label ? (
                  <span className="sr-only">, {label.toLowerCase()}</span>
                ) : null}
              </p>
            </div>
          </li>
        );
      })}
    </ol>
  );
}

/** `part` as a percentage of `whole`, to 3 decimals. 0 when there is no whole. */
function percent(part: number, whole: number) {
  return whole > 0 ? Math.round((part / whole) * 100_000) / 1000 : 0;
}
