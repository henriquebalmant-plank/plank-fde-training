import { describe, expect, test } from "vitest";

import { customer } from "./customer";
import { applyRules, normalizePhone, rules, RulesSchema } from "./rules";

const contact = {
  name: "Ana Reyes",
  email: null as string | null,
  phone: null as string | null,
  company: null as string | null,
};
const ticket = {
  title: "Something else",
  body: "",
  team: null as string | null,
};

const ruleOf = (id: string) => rules.find((rule) => rule.id === id)!;

/** The messages of a table that must be refused, each after its path. */
function refused(input: unknown): string[] {
  const { error } = RulesSchema.safeParse(input);
  return (error?.issues ?? []).map(
    ({ path, message }) => `${path.join(".")}: ${message}`,
  );
}

describe("the table", () => {
  test("has unique ids and real teams", () => {
    expect(new Set(rules.map(({ id }) => id)).size).toBe(rules.length);
    const teams = customer.teams.map(({ id }) => id);
    const routed = rules.flatMap(({ then }) =>
      "set" in then && "team" in then.set ? [then.set.team] : [],
    );
    expect(routed.slice(0, 3)).toEqual([
      "finance",
      "engineering",
      "operations",
    ]);
    for (const team of routed) expect(teams).toContain(team);
  });

  test("is refused with a duplicate id", () => {
    expect(refused([...rules, rules[0]])).toEqual([
      `${rules.length}.id: There is already a rule "contact-phone".`,
    ]);
  });

  test("is refused with a team the customer doesn't have", () => {
    const rule = {
      ...ruleOf("ticket-finance"),
      then: { set: { team: "support" } },
    };
    expect(refused([rule])).toEqual([
      '0.then.set.team: There is no team "support".',
    ]);
  });

  test("is refused when it changes an invoice, which records no changes", () => {
    const rule = {
      ...ruleOf("invoice-over-5000"),
      then: { set: { terms: "Net 30" } },
    };
    expect(refused([rule])).toEqual([
      "0.then: A rule on an invoice can only flag a field.",
    ]);
  });

  test("is refused with a broken pattern or an unknown action", () => {
    expect(
      refused([
        { ...ruleOf("contact-phone"), when: { phone: { matches: "(" } } },
      ]),
    ).toHaveLength(1);
    expect(
      refused([{ ...ruleOf("contact-phone"), then: { delete: "phone" } }]),
    ).toHaveLength(1);
  });
});

describe("normalizePhone", () => {
  test.each([
    ["(555) 010-0142", "+15550100142"],
    ["555.010.0142", "+15550100142"],
    ["1 555 010 0142", "+15550100142"],
    ["+1 555 010 0142 ext. 12", "+15550100142"],
    ["+49 30 123456", "+4930123456"],
    ["0049 30 123456", "+4930123456"],
    ["+44 (0)20 7946 0142", "+442079460142"],
    ["555-0142", "+5550142"],
  ])("writes %s as %s", (typed, phone) => {
    expect(normalizePhone(typed)).toBe(phone);
    expect(normalizePhone(phone)).toBe(phone);
  });

  test.each(["", "none", "555 014", "020 7946 0142", "1234567890123456"])(
    'refuses "%s"',
    (typed) => {
      expect(normalizePhone(typed)).toBeUndefined();
    },
  );
});

describe("contact rules", () => {
  test("write the phone as E.164 and record both forms", () => {
    const given = { ...contact, phone: "(555) 010-0142" };
    expect(applyRules("contact", given)).toEqual({
      record: { ...contact, phone: "+15550100142" },
      applied: [
        {
          rule: "contact-phone",
          field: "phone",
          from: "(555) 010-0142",
          to: "+15550100142",
        },
      ],
      flags: [],
    });
    expect(given.phone).toBe("(555) 010-0142");
  });

  test.each(["+15550100142", "020 7946 0142", "ext 12", null])(
    "record nothing for the phone %s",
    (phone) => {
      expect(applyRules("contact", { ...contact, phone })).toEqual({
        record: { ...contact, phone },
        applied: [],
        flags: [],
      });
    },
  );

  test.each([
    ["ana@brightline-retail.example", "Brightline Retail"],
    ["ana@mail.cascadiamillwork.co.uk", "Cascadiamillwork"],
  ])("name the company of %s", (email, company) => {
    const { record, applied } = applyRules("contact", { ...contact, email });
    expect(record.company).toBe(company);
    expect(applied).toEqual([
      { rule: "contact-company", field: "company", from: null, to: company },
    ]);
  });

  test("keep a company that is there, and take none from a personal mailbox", () => {
    const named = { ...contact, email: "ana@acme.example", company: "Acme Co" };
    expect(applyRules("contact", named).applied).toEqual([]);
    const personal = { ...contact, email: "ana@gmail.com" };
    expect(applyRules("contact", personal).applied).toEqual([]);
  });
});

describe("ticket rules", () => {
  test.each([
    ["Supplier invoice 4471 is wrong", "finance"],
    ["LOGIN fails on the handheld", "engineering"],
    ["Label printer jams at packing", "operations"],
  ])('send "%s" to %s', (title, team) => {
    const { record, applied } = applyRules("ticket", { ...ticket, title });
    expect(record.team).toBe(team);
    expect(applied).toEqual([
      { rule: `ticket-${team}`, field: "team", from: null, to: team },
    ]);
  });

  test("take the first team that fits, and only that one", () => {
    const team = (title: string) => {
      const { record, applied } = applyRules("ticket", { ...ticket, title });
      expect(applied).toHaveLength(1);
      return record.team;
    };
    expect(team("Order refund missing on the website invoice")).toBe("finance");
    expect(team("Website shows the wrong stock")).toBe("engineering");
  });

  test("leave a routed ticket alone", () => {
    const routed = { ...ticket, title: "Invoice is wrong", team: "people" };
    expect(applyRules("ticket", routed)).toEqual({
      record: routed,
      applied: [],
      flags: [],
    });
  });

  test("read the title only, and whole words", () => {
    for (const given of [
      { ...ticket, body: "The invoice for the order is wrong" },
      { ...ticket, title: "Reword the accessible label in order to fit" },
    ]) {
      expect(applyRules("ticket", given).record.team).toBeNull();
    }
  });
});

describe("the invoice rule", () => {
  test.each([
    [5000, []],
    [5000.01, ["total"]],
    [null, []],
  ])("for a total of %s flags %j", (total, flags) => {
    const invoice = { total, currency: "EUR" };
    expect(applyRules("invoice", invoice)).toEqual({
      record: invoice,
      applied: [],
      flags,
    });
  });
});

test("each rule sees the record as the rules before it left it", () => {
  const table = RulesSchema.parse([
    { id: "a", on: "ticket", when: {}, then: { set: { title: "Invoice" } } },
    ...rules,
  ]);
  const { record, applied } = applyRules("ticket", ticket, table);
  expect(record.team).toBe("finance");
  expect(applied.map(({ rule }) => rule)).toEqual(["a", "ticket-finance"]);
});
