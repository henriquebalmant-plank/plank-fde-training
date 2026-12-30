import { describe, expect, test } from "vitest";

import { catalogFor } from "@/lib/catalog";
import { PRIORITIES } from "@/lib/request-model";
import { TEAMS } from "@/lib/teams";

const COMPONENTS = [
  "Page",
  "Stack",
  "Grid",
  "Card",
  "Heading",
  "Text",
  "Metric",
  "Progress",
  "Badge",
  "Alert",
  "Table",
  "BarChart",
  "LineChart",
  "PieChart",
  "Timeline",
  "Tabs",
  "Form",
  "Input",
  "Textarea",
  "Select",
  "Checkbox",
  "Button",
];

const catalog = catalogFor(TEAMS);

describe("catalog", () => {
  test("has the 22 components, more than the 15 the course asks for", () => {
    expect(catalog.componentNames.length).toBeGreaterThanOrEqual(15);
    expect(catalog.componentNames).toEqual(COMPONENTS);
  });

  test("has one action, submit_request", () => {
    expect(catalog.actionNames).toEqual(["submit_request"]);
  });
});

describe("catalog.prompt()", () => {
  const lines = catalog.prompt().split("\n");

  test.each(COMPONENTS)("lists %s with its props", (name) => {
    expect(lines.some((line) => line.startsWith(`- ${name}: {`))).toBe(true);
  });

  test("lists submit_request with its params and their allowed values", () => {
    const line = lines.find((line) => line.startsWith("- submit_request:"));
    for (const word of [
      "title",
      "details",
      "team",
      "priority",
      ...TEAMS,
      ...PRIORITIES,
    ]) {
      expect(line).toContain(word);
    }
  });
});
