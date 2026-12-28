import { describe, expect, test } from "vitest";

import file from "../../content/customer.json";
import { customer, CustomerSchema, teamList } from "./customer";

/** The messages of a file that must be refused, each after its path. */
function refused(input: unknown): string[] {
  const { error } = CustomerSchema.safeParse(input);
  return (error?.issues ?? []).map(
    ({ path, message }) => `${path.join(".")}: ${message}`,
  );
}

describe("CustomerSchema", () => {
  test("parses content/customer.json", () => {
    expect(CustomerSchema.parse(file)).toEqual(file);
    expect(customer).toEqual(file);
  });

  test("refuses a filing rule that names no team", () => {
    const filing = { ...file.filing, letter: "support" };
    expect(refused({ ...file, filing })).toEqual([
      'filing.letter: There is no team "support".',
    ]);
  });

  test("refuses a team named twice", () => {
    const teams = [...file.teams, { ...file.teams[0], label: "Builders" }];
    expect(refused({ ...file, teams })).toEqual([
      'teams.5.id: There is already a team "engineering".',
    ]);
  });

  test.each(["Legal", "customer-care", "team2", ""])(
    'refuses the team id "%s"',
    (id) => {
      const teams = [...file.teams, { id, label: "Extra", files: ["x"] }];
      expect(refused({ ...file, teams })).toEqual([
        "teams.5.id: Use only the letters a to z.",
      ]);
    },
  );

  test("refuses a misspelled key and an unknown section", () => {
    const teams = [{ ...file.teams[0], ask: "x" }, ...file.teams.slice(1)];
    expect(refused({ ...file, teams })).toHaveLength(1);
    expect(refused({ ...file, customerSections: ["secrets"] })).toHaveLength(1);
  });
});

test("teamList joins the ids into a phrase", () => {
  expect(teamList(customer.teams)).toBe(
    "engineering, design, operations, finance and people",
  );
  expect(teamList(customer.teams.slice(0, 1))).toBe("engineering");
});
