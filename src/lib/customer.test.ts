import { describe, expect, test } from "vitest";

import file from "../../content/customers/fieldstone-supply.json";
import { customer, CustomerSchema, loadCustomer, teamList } from "./customer";

/** The messages of a file that must be refused, each after its path. */
function refused(input: unknown): string[] {
  const { error } = CustomerSchema.safeParse(input);
  return (error?.issues ?? []).map(
    ({ path, message }) => `${path.join(".")}: ${message}`,
  );
}

describe("CustomerSchema", () => {
  test("is Fieldstone Supply when CUSTOMER is unset", () => {
    expect(CustomerSchema.parse(file)).toEqual(file);
    expect(customer).toEqual({ ...file, id: "fieldstone-supply" });
  });

  test("refuses a filing rule that names no team", () => {
    const filing = { ...file.filing, letter: "support" };
    expect(refused({ ...file, filing })).toEqual([
      'filing.letter: There is no team "support".',
    ]);
  });

  test("refuses an escalation to no team", () => {
    const escalation = { ...file.escalation, hr: "support" };
    expect(refused({ ...file, escalation })).toEqual([
      'escalation.hr: There is no team "support".',
    ]);
  });

  test.each(["../src", "knowledge/../..", "/etc", "eval", ""])(
    'refuses the knowledge folder "%s"',
    (knowledge) => {
      expect(refused({ ...file, knowledge })).toHaveLength(1);
    },
  );

  test("refuses a bad route and a bad task, naming the field", () => {
    const settings = (routes: object) => ({ ...file, settings: { routes } });
    expect(refused(settings({ chat: ["anthropic/medium"] }))[0]).toMatch(
      /^settings\.routes\.chat\.0: This isn't a route/,
    );
    expect(refused(settings({ chatt: ["anthropic/small"] }))[0]).toMatch(
      /^settings\.routes: .*"chatt"/,
    );
  });

  test("may shorten a retention window, never lengthen it", () => {
    const refusedWith = (retention: object) =>
      refused({ ...file, settings: { retention } });
    expect(refusedWith({ tracesDays: 90, documentsDays: 1 })).toEqual([]);
    expect(refusedWith({ tracesDays: 91, documentsDays: 31 })).toEqual([
      "settings.retention.tracesDays: A customer may only shorten this: use 90 or fewer.",
      "settings.retention.documentsDays: A customer may only shorten this: use 30 or fewer.",
    ]);
    for (const tracesDays of [0, -1, 1.5]) {
      expect(refusedWith({ tracesDays })[0]).toMatch(
        /^settings\.retention\.tracesDays: /,
      );
    }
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

describe("loadCustomer", () => {
  test.each(["../defaults", "a/b", "Fieldstone", ""])(
    'refuses the id "%s"',
    (id) => {
      expect(() => loadCustomer(id)).toThrow(`Invalid CUSTOMER "${id}"`);
    },
  );

  test("names the file that is missing", () => {
    expect(() => loadCustomer("nobody")).toThrow(
      "no file content/customers/nobody.json",
    );
  });
});

test("teamList joins the ids into a phrase", () => {
  expect(teamList(customer.teams)).toBe(
    "engineering, design, operations, finance and people",
  );
  expect(teamList(customer.teams.slice(0, 1))).toBe("engineering");
});
