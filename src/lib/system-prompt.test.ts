import { describe, expect, test } from "vitest";

import { SYSTEM_PROMPT } from "@/lib/system-prompt";

const words = SYSTEM_PROMPT.split(/\s+/).filter(Boolean);
const [identity, sources, safety, style] = SYSTEM_PROMPT.split("\n\n");

describe("SYSTEM_PROMPT", () => {
  test("stays under 200 words", () => {
    expect(words.length).toBeLessThan(200);
  });

  test("has exactly four parts", () => {
    expect(SYSTEM_PROMPT.split("\n\n")).toHaveLength(4);
  });

  test("part 1 says who WorkBot is and whom it serves", () => {
    expect(identity).toMatch(/You are WorkBot/);
    expect(identity).toMatch(/employee/);
  });

  test("part 2 sets the sources and the team to ask", () => {
    expect(sources).toMatch(/policy documents/);
    expect(sources).toMatch(/name the document/);
    expect(sources).toMatch(/name the team to ask/);
  });

  test("part 3 sets the safety rules", () => {
    expect(safety).toMatch(/limit, amount or deadline/);
    expect(safety).toMatch(/personal details/);
    expect(safety).toMatch(/cannot approve/);
    expect(safety).toMatch(/security incidents/);
    expect(safety).toMatch(/HR matters/);
  });

  test("part 4 sets the style", () => {
    expect(style).toMatch(/brief, plain/);
  });

  test("names a team to ask for each area", () => {
    for (const team of ["People", "Finance", "Operations", "Engineering"]) {
      expect(SYSTEM_PROMPT).toContain(team);
    }
  });
});
