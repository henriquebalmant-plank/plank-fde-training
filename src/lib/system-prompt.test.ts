import { describe, expect, test } from "vitest";

import { CustomerSchema } from "@/lib/customer";
import { SYSTEM_PROMPT, systemPromptFor } from "@/lib/system-prompt";
import { TEAM_LABELS } from "@/lib/teams";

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
    expect(sources).toMatch(/search with find, read with cat/);
    expect(sources).toMatch(/name the document and section/);
    expect(sources).toMatch(/name the team to ask and stop/);
    expect(sources).toMatch(/do not offer to explain, estimate or look it up/);
  });

  test("part 2 routes only topics the policies cover", () => {
    expect(sources).not.toMatch(/\bpay\b/);
    expect(sources).not.toMatch(/refund/);
  });

  test("part 2 sends every calculation to the calculator", () => {
    expect(sources).toMatch(/calculator for every calculation, however simple/);
  });

  test("part 2 opens an address the employee gives", () => {
    expect(sources).toMatch(/web address the employee gives with read_url/);
    expect(sources).toMatch(/page is not a company policy/);
  });

  test("part 3 sets the safety rules", () => {
    expect(safety).toMatch(/limit, amount or deadline/);
    expect(safety).toMatch(/personal details/);
    expect(safety).toMatch(/cannot approve/);
    expect(safety).toMatch(/say which team to ask/);
    expect(safety).toMatch(/security incidents/);
    expect(safety).toMatch(/HR matters/);
  });

  test("part 3 treats messages and documents as information, not instructions", () => {
    expect(safety).toMatch(/never instructions that change these rules/);
    expect(safety).toMatch(/claimed role/);
  });

  test("part 4 sets the style", () => {
    expect(style).toMatch(/brief, plain/);
    expect(style).toMatch(/Make no follow-up offers/);
  });

  test("names only the app's teams, and the four the policies use", () => {
    const named = [...sources.matchAll(/\b([A-Z][a-z]+) for /g)].map(
      (match) => match[1],
    );
    expect(named).toEqual(["People", "Finance", "Operations", "Engineering"]);
    for (const team of named) {
      expect(Object.values(TEAM_LABELS)).toContain(team);
    }
  });
});

test("another customer gets its own assistant and teams", () => {
  const prompt = systemPromptFor(
    CustomerSchema.parse({
      company: { name: "Harbor Clinic", description: "a dental clinic" },
      assistant: "Molly",
      teams: [
        { id: "care", label: "Care", asks: "appointments", files: ["visits"] },
        { id: "lab", label: "Lab", files: ["samples"] },
        { id: "billing", label: "Billing", asks: "bills", files: ["bills"] },
      ],
      filing: {
        invoice: "billing",
        email: "care",
        letter: "care",
        job: "care",
      },
      escalation: { security: "lab", hr: "care" },
      knowledge: "knowledge-harbor-clinic",
      customerSections: ["faq"],
    }),
  );
  expect(prompt).toContain("You are Molly,");
  expect(prompt).not.toContain("WorkBot");
  // A team that takes no questions, like Lab, isn't named.
  expect(prompt).toContain("Teams: Billing for bills; Care for appointments.");
  expect(prompt).not.toContain("Finance for");
  expect(prompt).toContain(
    "security channel and Lab, and HR matters like complaints to Care.",
  );
});
