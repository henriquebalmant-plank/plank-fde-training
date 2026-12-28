import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test } from "vitest";

import {
  BarChart,
  LineChart,
  PieChart,
  Timeline,
  type Point,
  type Tone,
} from "@/components/charts";

const TEAMS: Point[] = [
  { label: "Engineering", value: 6 },
  { label: "Operations", value: 3 },
];
const zeros = TEAMS.map(({ label }) => ({ label, value: 0 }));

const count = (html: string, pattern: RegExp) =>
  [...html.matchAll(pattern)].length;

describe.each([
  ["Bar chart", BarChart],
  ["Line chart", LineChart],
  ["Pie chart", PieChart],
])("%s", (kind, Chart) => {
  const render = (props: Parameters<typeof Chart>[0]) =>
    renderToStaticMarkup(<Chart {...props} />);

  test("says there is no data for an empty or missing list", () => {
    for (const data of [[], undefined, null as unknown as undefined]) {
      const html = render({ title: "By team", data });
      expect(html).toContain("By team");
      expect(html).toContain("No data to show.");
      expect(html).not.toContain("<svg");
    }
  });

  test("has an accessible name, with or without a title", () => {
    expect(render({ title: "By team", data: TEAMS })).toContain(
      `aria-label="By team, ${kind.toLowerCase()}"`,
    );
    expect(render({ title: null, data: TEAMS })).toContain(
      `aria-label="${kind}"`,
    );
  });

  test("shows every label and value as text", () => {
    const text = render({ data: TEAMS }).replace(/<[^>]*>/g, " ");
    for (const word of ["Engineering", "6", "Operations", "3"]) {
      expect(text).toContain(word);
    }
  });

  test("draws zeros, one point, negative and broken values without NaN", () => {
    for (const data of [
      zeros,
      [TEAMS[0]],
      [{ label: "Only", value: 0 }],
      [...TEAMS, { label: "Refunds", value: -4 }],
      [...TEAMS, { label: "Broken", value: undefined as unknown as number }],
    ]) {
      expect(render({ data })).not.toMatch(/NaN|Infinity|undefined/);
    }
  });
});

describe("BarChart", () => {
  test("reads a number sent as text", () => {
    const data = TEAMS.map(({ label, value }) => ({
      label,
      value: String(value) as unknown as number,
    }));
    const html = renderToStaticMarkup(<BarChart data={data} />);
    expect(html).toContain("width:100%");
    expect(html).toContain("width:50%");
    expect(html).toContain(">6<");
  });

  test("keeps a value that isn't a number at 0", () => {
    const data = ["n/a", "", " ", null].map((value) => ({
      label: "Broken",
      value: value as unknown as number,
    }));
    const html = renderToStaticMarkup(<BarChart data={data} />);
    expect(count(html, />0</g)).toBe(4);
    expect(html).not.toContain("NaN");
  });

  test("sizes each bar against the largest", () => {
    const html = renderToStaticMarkup(<BarChart data={TEAMS} />);
    expect(html).toContain("width:100%");
    expect(html).toContain("width:50%");
  });

  test("gives zeros and negative values no bar", () => {
    const data = [...zeros, { label: "Refunds", value: -4 }];
    const html = renderToStaticMarkup(<BarChart data={data} />);
    expect(count(html, /width:0%/g)).toBe(3);
    expect(html).toContain("-4");
  });
});

describe("LineChart", () => {
  const path = (data: Point[]) =>
    renderToStaticMarkup(<LineChart data={data} />).match(/ d="([^"]*)"/)?.[1];

  test("runs from the first point to the last, measured from zero", () => {
    expect(path(TEAMS)).toBe("M0 0 L100 50");
  });

  test("doesn't print undefined for a missing label", () => {
    const data = [TEAMS[0], { value: 3 } as Point];
    const html = renderToStaticMarkup(<LineChart data={data} />);
    expect(html).not.toContain("undefined");
  });

  test("puts zeros on the baseline and one point in the middle", () => {
    expect(path(zeros)).toBe("M0 100 L100 100");
    expect(path([TEAMS[0]])).toBe("M50 0");
  });

  test("labels at most 5 of many points, always the last, and names them all", () => {
    const days = Array.from({ length: 30 }, (_, i) => ({
      label: `Day ${i + 1}`,
      value: i,
    }));
    const html = renderToStaticMarkup(<LineChart data={days} />);
    const labels = [...html.matchAll(/>(Day \d+)</g)].map(([, label]) => label);
    expect(labels).toHaveLength(5);
    expect(labels.at(-1)).toBe("Day 30");
    expect(html).toContain("Day 1 0, Day 2 1, Day 3 2");
  });
});

describe("PieChart", () => {
  const render = (data: Point[]) =>
    renderToStaticMarkup(<PieChart data={data} />);

  test("draws each share, with a line between slices", () => {
    const html = render(TEAMS);
    expect(html).toContain('stroke-dasharray="66.667 33.333"');
    expect(html).toContain('stroke-dasharray="33.333 66.667"');
    expect(count(html, /<line /g)).toBe(2);
  });

  test("draws one full slice with no line across it", () => {
    const html = render([TEAMS[0], { label: "Design", value: 0 }]);
    expect(count(html, /stroke="var\(--chart-1\)"/g)).toBe(1);
    expect(html).not.toContain("stroke-dasharray");
    expect(html).not.toContain("<line ");
    expect(html).toContain("Design");
  });

  test("draws an empty circle for all zeros", () => {
    const html = render(zeros);
    expect(html).toContain('fill="var(--muted)"');
    expect(html).not.toContain("stroke-dasharray");
  });
});

describe("Timeline", () => {
  const render = (tone: Tone | null, detail: string | null) =>
    renderToStaticMarkup(
      <Timeline
        items={[{ title: "Router replaced", date: "21 Dec", detail, tone }]}
      />,
    );

  test("says there are no events for an empty or missing list", () => {
    for (const items of [[], undefined]) {
      expect(renderToStaticMarkup(<Timeline items={items} />)).toContain(
        "No events to show.",
      );
    }
  });

  test("shows an event's title, date and detail", () => {
    const html = render(null, "Operations, urgent");
    expect(html).toContain("Router replaced");
    expect(html).toContain("21 Dec · Operations, urgent");
  });

  test("puts a tone in words, not only in the dot's colour", () => {
    expect(render("danger", null)).toContain("21 Dec · Danger");
    expect(render("danger", "Operations")).toContain(", danger</span>");
    expect(render(null, null)).toContain(">21 Dec</p>");
  });
});
