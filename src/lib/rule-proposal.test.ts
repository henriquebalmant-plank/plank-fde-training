import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { MockLanguageModelV4 } from "ai/test";
import { afterEach, beforeEach, describe, expect, test } from "vitest";

import { customer } from "./customer";
import { query } from "./db";
import { parseRules } from "./rule-language";
import { approve, dryRun, proposeRule } from "./rule-proposal";
import { rules } from "./rules";
import { fromIssue, upsertContact, upsertTickets } from "./unified";

/** A model that gives these replies, one per call. */
function scripted(...replies: string[]) {
  const model: MockLanguageModelV4 = new MockLanguageModelV4({
    doGenerate: async () => ({
      content: [
        { type: "text", text: replies[model.doGenerateCalls.length - 1] },
      ],
      finishReason: { unified: "stop", raw: undefined },
      usage: {
        inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 },
        outputTokens: { total: 1, text: 1, reasoning: 0 },
      },
      warnings: [],
    }),
  });
  return model;
}

/** What the model was sent on its nth call: each message's role and text. */
const sent = (model: MockLanguageModelV4, call: number) =>
  model.doGenerateCalls[call].prompt.map(({ role, content }) => [
    role,
    typeof content === "string"
      ? content
      : content.map((part) => (part.type === "text" ? part.text : "")).join(""),
  ]);

const TEAM = customer.teams[0].id;
const LINE = `rule ticket-parking on ticket when team is missing and title matches "\\bparking\\b" then set team to "${TEAM}"`;
const [RULE] = parseRules(LINE);

describe("proposeRule", () => {
  test("sends the grammar, the fields, the teams and the rules so far", async () => {
    const model = scripted(LINE);
    expect(await proposeRule("Send parking to them", model)).toEqual(RULE);

    expect(model.doGenerateCalls).toHaveLength(1);
    const [[, instructions], user] = sent(model, 0);
    expect(user).toEqual(["user", '{"request":"Send parking to them"}']);
    expect(instructions).toContain("Table = Rule+");
    expect(instructions).toContain("- contact: name, email, phone, company");
    for (const { id } of customer.teams) {
      expect(instructions).toContain(`- ${id} (`);
    }
    for (const { id } of rules) expect(instructions).toContain(`rule ${id} on`);
  });

  test.each([
    [
      "doesn't parse",
      LINE.replace("matches", "contains"),
      'Line 1, col 62: expected "over", "is", or "matches".',
    ],
    [
      "repeats an id",
      LINE.replace("ticket-parking", rules[0].id),
      `There is already a rule "${rules[0].id}".`,
    ],
    [
      "names a team the customer lacks",
      LINE.replace(`"${TEAM}"`, '"parking"'),
      'There is no team "parking".',
    ],
    [
      "names a field the kind lacks",
      LINE.replace("title", "subject"),
      'A rule on a ticket can\'t use the field "subject".',
    ],
    ["is 2 rules", `${LINE}\n${LINE}`, "Expected one rule, and got 2."],
    ["is empty", "", "Expected one rule, and got 0."],
  ])("sends back a reply that %s, with the error", async (_, bad, problem) => {
    const model = scripted(bad, LINE);
    expect(await proposeRule("Send parking to them", model)).toEqual(RULE);

    expect(model.doGenerateCalls).toHaveLength(2);
    const [assistant, user] = sent(model, 1).slice(-2);
    expect(assistant).toEqual(["assistant", bad || "(empty)"]);
    expect(user[0]).toBe("user");
    expect(user[1]).toContain(problem);
  });

  test("throws when the second reply is refused too", async () => {
    const model = scripted("I can't do that.", "Sorry.");
    await expect(proposeRule("Delete every ticket", model)).rejects.toThrow(
      /refused twice\. The last one: Sorry\.\nLine 1, col 1: expected/,
    );
    expect(model.doGenerateCalls).toHaveLength(2);
  });
});

describe("dryRun", () => {
  beforeEach(async () => {
    await query("delete from tickets");
    await query("delete from contacts");
  });

  const issue = (number: number, title: string) =>
    fromIssue("acme/desk", {
      number,
      title,
      state: "open",
      updated_at: "2026-12-01T09:00:00Z",
    });

  test("lists what changes in 2 stored tickets, and writes nothing", async () => {
    await upsertTickets(query, [
      issue(1, "Parking permit for a visitor"),
      issue(2, "The kitchen tap drips"),
    ]);
    const before = await query("select * from tickets order by id");

    expect(await dryRun(query, RULE)).toEqual({
      checked: 2,
      effects: [
        {
          id: "github#1",
          label: "Parking permit for a visitor",
          changes: [
            { rule: "ticket-parking", field: "team", from: null, to: TEAM },
          ],
          flags: [],
        },
      ],
    });
    expect(await query("select * from tickets order by id")).toEqual(before);
  });

  test("reads the newest 100 at most", async () => {
    await upsertTickets(
      query,
      Array.from({ length: 101 }, (_, i) => issue(i + 1, "Parking")),
    );
    const { checked, effects } = await dryRun(query, RULE);
    expect([checked, effects.length]).toEqual([100, 100]);
  });

  test("reads contacts as the rules left them", async () => {
    await upsertContact(query, {
      id: "document#ana@acme.example",
      source: "document",
      name: "Ana Reyes",
      email: "ana@acme.example",
      phone: null,
      company: null,
      raw: {},
      applied: [],
    });
    const [rule] = parseRules(
      'rule acme on contact when company matches "^acme$" then set company to "Acme Paper"',
    );
    const { effects } = await dryRun(query, rule);
    expect(effects).toMatchObject([
      { label: "Ana Reyes", changes: [{ from: "Acme", to: "Acme Paper" }] },
    ]);
  });

  test("lists an invoice's new flags only", async () => {
    const [{ id }] = await query<{ id: string }>(
      `insert into requests (title, details, team, priority)
       values ('Invoices', 'Two of them', $1, 'low') returning id`,
      [TEAM],
    );
    for (const [name, review] of [
      ["new.pdf", []],
      ["listed.pdf", ["terms"]],
    ]) {
      await query(
        `insert into documents (request_id, type, name, data, confidence, review)
         values ($1, 'invoice', $2, $3, $4, $5)`,
        [id, name, { terms: null, total: 10 }, {}, review],
      );
    }
    const [rule] = parseRules(
      "rule no-terms on invoice when terms is missing then flag terms",
    );
    const { checked, effects } = await dryRun(query, rule);
    expect(checked).toBe(2);
    expect(effects).toMatchObject([
      { label: "new.pdf", changes: [], flags: ["terms"] },
    ]);
  });
});

describe("approve", () => {
  let folder: string;
  beforeEach(async () => {
    folder = await mkdtemp(path.join(tmpdir(), "rule-"));
  });
  afterEach(() => rm(folder, { recursive: true }));

  test.each([
    ["ends its last line", "# Ours\nrule a on ticket then flag team\n"],
    ["doesn't", "# Ours\nrule a on ticket then flag team"],
  ])("makes a file that %s one line longer", async (_, text) => {
    const file = path.join(folder, "acme.rules");
    await writeFile(file, text);
    await approve(RULE, file);
    expect(await readFile(file, "utf8")).toBe(`${text.trimEnd()}\n${LINE}\n`);
  });

  test("starts the file of a customer that has none", async () => {
    const file = path.join(folder, "new.rules");
    await approve(RULE, file);
    expect(await readFile(file, "utf8")).toBe(`${LINE}\n`);
  });
});
