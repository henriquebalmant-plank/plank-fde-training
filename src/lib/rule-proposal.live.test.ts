import { createAnthropic } from "@ai-sdk/anthropic";
import { expect, test } from "vitest";

import { customer } from "./customer";
import { parseRules, printRules } from "./rule-language";
import { proposeRule } from "./rule-proposal";
import { applyRules } from "./rules";

// Calls the real Anthropic API once or twice with claude-haiku-5-5: under a
// cent.
test("claude-haiku-5-5 writes a rule that routes to the right team", async () => {
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) {
    throw new Error(
      "Add ANTHROPIC_API_KEY to .env.local to run pnpm test:live",
    );
  }
  const team = customer.teams[0];
  const rule = await proposeRule(
    `Send tickets about parking permits to ${team.label}`,
    createAnthropic({ apiKey })("claude-haiku-5-5"),
  );
  const line = printRules([rule]);
  console.log(line);

  expect(parseRules(line)).toEqual([rule]);
  const routed = (title: string) =>
    applyRules("ticket", { title, body: "", team: null }, [rule]).record.team;
  expect(routed("Parking permit for a visitor")).toBe(team.id);
  expect(routed("The kitchen tap drips")).toBeNull();
});
