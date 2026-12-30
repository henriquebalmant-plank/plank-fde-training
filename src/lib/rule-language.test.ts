import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterEach, describe, expect, test } from "vitest";

import { parseRules, printRules } from "./rule-language";
import { loadRules, rules, type Rule } from "./rules";

/** The table of Day 28, as its JSON file had it. */
const DAY_28: Rule[] = [
  {
    id: "contact-phone",
    on: "contact",
    when: { phone: { matches: "\\d(\\D*\\d){6}" } },
    then: { normalize: "phone" },
  },
  {
    id: "contact-company",
    on: "contact",
    when: {
      company: { missing: true },
      email: {
        matches:
          "@(?!(gmail|googlemail|outlook|hotmail|live|msn|yahoo|icloud|me|aol|proton|protonmail|gmx|users\\.noreply\\.github)\\.)",
      },
    },
    then: { companyFromEmail: true },
  },
  {
    id: "ticket-finance",
    on: "ticket",
    when: {
      team: { missing: true },
      title: {
        matches:
          "\\b(invoices?|invoicing|billing|payments?|payable|receivable|expenses?|budgets?|purchases?|purchasing|vendors?|suppliers?|contracts?)\\b",
      },
    },
    then: { set: { team: "finance" } },
  },
  {
    id: "ticket-engineering",
    on: "ticket",
    when: {
      team: { missing: true },
      title: {
        matches:
          "\\b(software|websites?|web ?pages?|integrations?|log[- ]?ins?|sign[- ]?ins?|passwords?|access|laptops?|vpn|bugs?)\\b",
      },
    },
    then: { set: { team: "engineering" } },
  },
  {
    id: "ticket-operations",
    on: "ticket",
    when: {
      team: { missing: true },
      title: {
        matches:
          "\\b((?<!\\bin )orders?|shipping|shipments?|deliver(y|ies)|stock|refunds?|returns|warehouses?|bays?|docks?|forklifts?|printers?|scanners?|badge readers?)\\b",
      },
    },
    then: { set: { team: "operations" } },
  },
  {
    id: "invoice-over-5000",
    on: "invoice",
    when: { total: { over: 5000 } },
    then: { flag: "total" },
  },
];

/** A rule on a ticket with this condition and this action. */
const rule = (when: string, then = "flag title") =>
  parseRules(`rule a on ticket ${when} then ${then}`)[0];

/** The error for a text that must be refused. */
function refused(text: string): string {
  try {
    parseRules(text);
  } catch (error) {
    return (error as Error).message;
  }
  throw new Error("The text was parsed.");
}

describe("each production", () => {
  test.each(["ticket", "contact", "invoice"])("a rule on a %s", (kind) => {
    expect(parseRules(`rule a-1 on ${kind} then flag total`)).toEqual([
      { id: "a-1", on: kind, when: {}, then: { flag: "total" } },
    ]);
  });

  test("a field that matches a pattern", () => {
    expect(rule('when title matches "vpn"').when).toEqual({
      title: { matches: "vpn" },
    });
  });

  test("a field that is missing", () => {
    expect(rule("when team is missing").when).toEqual({
      team: { missing: true },
    });
  });

  test.each([
    ["5000", 5000],
    ["-0.5", -0.5],
    ["1e21", 1e21],
  ])("a field over %s", (typed, over) => {
    expect(rule(`when total over ${typed}`).when).toEqual({ total: { over } });
  });

  test("conditions joined by and, in their order", () => {
    const { when } = rule('when team is missing and title matches "vpn"');
    expect(Object.entries(when)).toEqual([
      ["team", { missing: true }],
      ["title", { matches: "vpn" }],
    ]);
  });

  test("an action that sets one field, or more", () => {
    expect(rule("", 'set team to "people"').then).toEqual({
      set: { team: "people" },
    });
    expect(rule("", 'set team to "people", state to "open"').then).toEqual({
      set: { team: "people", state: "open" },
    });
  });

  test("the company from the email, which leaves both words as fields", () => {
    expect(rule("", "set company from email").then).toEqual({
      companyFromEmail: true,
    });
    expect(rule("", 'set company to "Acme", email to ""').then).toEqual({
      set: { company: "Acme", email: "" },
    });
  });

  test("a phone to normalize", () => {
    expect(rule("", "normalize phone").then).toEqual({ normalize: "phone" });
  });
});

describe("the text", () => {
  test("may be empty, or only spaces and comments", () => {
    expect(parseRules("")).toEqual([]);
    expect(parseRules(" \n# Nothing yet.\n")).toEqual([]);
  });

  test("may have comments and line breaks anywhere between words", () => {
    const text = `
      # Routes the network.
      rule a on ticket # all of them
        when title matches "#vpn"
        then flag title
      rule b on ticket then flag team`;
    expect(parseRules(text).map(({ id }) => id)).toEqual(["a", "b"]);
    expect(parseRules(text)[0].when).toEqual({ title: { matches: "#vpn" } });
  });
});

describe("escapes", () => {
  test.each([
    [String.raw`\"`, `"`],
    [String.raw`\\`, "\\"],
    [String.raw`\d`, String.raw`\d`],
    [String.raw`\n`, String.raw`\n`],
    [String.raw`\\\d`, String.raw`\\d`],
  ])("%s is read as %s", (typed, text) => {
    expect(rule("", `set title to "${typed}"`).then).toEqual({
      set: { title: text },
    });
  });

  test.each([
    `"`,
    "\\",
    String.raw`\\`,
    String.raw`\"`,
    String.raw`\\"\\\d\\`,
    String.raw`\d "x" \\ \"`,
  ])("%s prints as text that reads back the same", (text) => {
    const table: Rule[] = [
      { id: "a", on: "ticket", when: {}, then: { set: { title: text } } },
    ];
    expect(parseRules(printRules(table))).toEqual(table);
  });

  test("a pattern prints without doubled backslashes", () => {
    expect(printRules([DAY_28[0]])).toBe(
      String.raw`rule contact-phone on contact when phone matches "\d(\D*\d){6}" then normalize phone` +
        "\n",
    );
  });
});

describe("a mistake is refused with its line and column", () => {
  test.each([
    [
      "a misspelled first word",
      "\nrul a on ticket then flag title",
      'Line 2, col 1: expected end of input or "rule".',
    ],
    [
      "a misspelled condition",
      'rule a on ticket\n  when title machtes "x" then flag title',
      'Line 2, col 14: expected "over", "is", or "matches".',
    ],
    [
      "an unknown kind",
      "rule a on tickets then flag title",
      "Line 1, col 11: expected a kind of record: ticket, contact or invoice.",
    ],
    [
      "a number with a comma",
      "rule a on invoice when total over 5,000 then flag total",
      'Line 1, col 36: expected "then".',
    ],
    [
      "a string that doesn't end on its line",
      'rule a on ticket then set team to "people\nrule b on ticket then flag team',
      "Line 1, col 35: expected a string in double quotes.",
    ],
    [
      "a field with 2 conditions",
      "rule a on ticket when title is missing and title over 3 then flag title",
      'Line 1, col 44: "title" is here twice.',
    ],
  ])("%s", (_name, text, message) => {
    expect(refused(text)).toBe(message);
  });

  test.each(["rule", "when", "is", "set", "from", "flag"])(
    "the keyword %s as a name",
    (keyword) => {
      expect(refused(`rule ${keyword} on ticket then flag title`)).toBe(
        "Line 1, col 6: expected a name.",
      );
      expect(refused(`rule a on ticket then flag ${keyword}`)).toBe(
        "Line 1, col 28: expected a name.",
      );
    },
  );

  test("but a name may start with a keyword", () => {
    const [{ id, then }] = parseRules(
      "rule set-team on ticket then flag island",
    );
    expect([id, then]).toEqual(["set-team", { flag: "island" }]);
  });
});

describe("printing", () => {
  test("the Day 28 table reads back as the same table", () => {
    const text = printRules(DAY_28);
    expect(parseRules(text)).toEqual(DAY_28);
    expect(text.trimEnd().split("\n")).toHaveLength(DAY_28.length);
  });

  test("refuses what the language can't say", () => {
    const table = (id: string, set: Record<string, string>): Rule[] => [
      { id, on: "ticket", when: {}, then: { set } },
    ];
    expect(() => printRules(table("when", { team: "it" }))).toThrow('"when"');
    expect(() => printRules(table("a", { "a b": "it" }))).toThrow('"a b"');
    expect(() => printRules(table("a", { team: "a\nb" }))).toThrow("2 lines");
    expect(() => printRules(table("a", {}))).toThrow("does nothing");
  });
});

describe("the files", () => {
  const folders: string[] = [];
  afterEach(async () => {
    for (const folder of folders.splice(0)) {
      await rm(folder, { recursive: true });
    }
  });

  /** A content folder with these rules: the product's and the customer's. */
  async function content(product: string, own?: string) {
    const folder = await mkdtemp(path.join(tmpdir(), "rules-"));
    folders.push(folder);
    await mkdir(path.join(folder, "customers"));
    await writeFile(path.join(folder, "rules.rules"), product);
    if (own !== undefined) {
      await writeFile(path.join(folder, "customers", "acme.rules"), own);
    }
    return folder;
  }

  test("start with the Day 28 table, with the invoice rule ahead of the tickets'", () => {
    const tickets = DAY_28.filter(({ on }) => on === "ticket");
    const others = DAY_28.filter(({ on }) => on !== "ticket");
    // Approved rules follow.
    expect(rules.slice(0, DAY_28.length)).toEqual([...others, ...tickets]);
  });

  test("are read in order, and a customer may have none", async () => {
    const product = "rule a on ticket then flag title";
    const own = "rule b on ticket then flag team";
    const ids = (folder: string) =>
      loadRules("acme", folder).map(({ id }) => id);
    expect(ids(await content(product, own))).toEqual(["a", "b"]);
    expect(ids(await content(product))).toEqual(["a"]);
  });

  test("a typo fails the load with its file, line and column", async () => {
    const folder = await content("", "# Ours\nrule b on ticket than flag team");
    expect(() => loadRules("acme", folder)).toThrow(
      'content/customers/acme.rules: Line 2, col 18: expected "then" or "when".',
    );
  });

  test("an unknown team or a repeated id fails the load with its rule", async () => {
    const rule = 'rule b on ticket then set team to "legal"';
    const folder = await content(rule, rule);
    expect(() => loadRules("acme", folder)).toThrow(
      /rule b, then\.set\.team: There is no team "legal"\..*rule b, id: There is already a rule "b"\./,
    );
  });
});
