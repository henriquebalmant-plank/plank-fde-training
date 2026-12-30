/* eslint-disable @typescript-eslint/no-unused-vars --
   Ohm requires an action to take one argument for each part of its rule. */
// The language of the rules, such as:
//
//   rule invoice-over-5000 on invoice when total over 5000 then flag total
//
// Ohm builds the parser from the grammar below, and the semantics build the
// objects that rules.ts runs. RulesSchema checks those there: the ids, the
// teams and the patterns. The terminal scripts (cli/) load this as plain Node.
import * as ohm from "ohm-js";

import type { Rule } from "./rules";

/**
 * A name that starts with a capital is a syntactic rule: it skips spaces and
 * comments between its parts. The others are lexical and skip nothing. Each
 * keyword ends where the word ends, so "on-call" is a name and not "on".
 */
export const GRAMMAR = String.raw`
  Rules {
    // Rule* would do, but its error for a misspelled first word leaves out
    // the word it expected.
    Table = Rule+  -- rules
          | end    -- empty

    Rule = rule ident on kind When? then Action

    When = when NonemptyListOf<Condition, and>

    Condition = ident matches string  -- matches
              | ident is missing      -- missing
              | ident over number     -- over

    Action = set company from email                 -- company
           | set NonemptyListOf<Assignment, ",">    -- set
           | normalize ident                        -- normalize
           | flag ident                             -- flag

    Assignment = ident to string

    kind (a kind of record: ticket, contact or invoice)
      = ("ticket" | "contact" | "invoice") ~nameChar

    ident (a name) = ~keyword (letterOrDigit nameChar*)
    nameChar = letterOrDigit | "-" | "_"
    letterOrDigit = "a".."z" | "A".."Z" | "0".."9"

    string (a string in double quotes) = "\"" stringChar* "\""
    stringChar = "\\\""             -- quote
               | "\\\\"             -- backslash
               | ~"\"" ~newline any -- other

    number (a number) = "-"? digit+ fraction? exponent? ~nameChar
    fraction = "." digit+
    exponent = ("e" | "E") ("+" | "-")? digit+

    keyword = rule | on | when | and | matches | is | missing | over | then
            | set | to | from | normalize | flag
    rule ("rule") = "rule" ~nameChar
    on ("on") = "on" ~nameChar
    when ("when") = "when" ~nameChar
    and ("and") = "and" ~nameChar
    matches ("matches") = "matches" ~nameChar
    is ("is") = "is" ~nameChar
    missing ("missing") = "missing" ~nameChar
    over ("over") = "over" ~nameChar
    then ("then") = "then" ~nameChar
    set ("set") = "set" ~nameChar
    to ("to") = "to" ~nameChar
    from ("from") = "from" ~nameChar
    normalize ("normalize") = "normalize" ~nameChar
    flag ("flag") = "flag" ~nameChar

    // Fields too, so they are words of one action and not keywords.
    company ("company") = "company" ~nameChar
    email ("email") = "email" ~nameChar

    space += comment
    comment = "#" (~newline any)*
    newline = "\n" | "\r"
  }
`;

const grammar = ohm.grammar(GRAMMAR);

function fail({ source }: ohm.Node, problem: string): never {
  const { lineNum, colNum } = source.getLineAndColumn();
  throw new Error(`Line ${lineNum}, col ${colNum}: ${problem}`);
}

/** The entries as an object. A field named twice would lose its first value. */
function record<T>(list: ohm.Node): Record<string, T> {
  const entries = new Map<string, T>();
  for (const node of list.asIteration().children) {
    const [field, value] = node.entry() as [string, T];
    if (entries.has(field)) fail(node, `"${field}" is here twice.`);
    entries.set(field, value);
  }
  return Object.fromEntries(entries);
}

const semantics = grammar
  .createSemantics()
  .addOperation<string>("text", {
    string: (_open, chars, _close) =>
      chars.children.map((char) => char.text()).join(""),
    stringChar_quote: (_escaped) => '"',
    stringChar_backslash: (_escaped) => "\\",
    // A backslash before anything else stays: "\d" is the pattern \d.
    stringChar_other: (char) => char.sourceString,
  })
  // A condition or an assignment: its field, and what it says of the field.
  .addOperation<[string, unknown]>("entry", {
    Condition_matches: (field, _matches, pattern) => [
      field.sourceString,
      { matches: pattern.text() },
    ],
    Condition_missing: (field, _is, _missing) => [
      field.sourceString,
      { missing: true },
    ],
    Condition_over: (field, _over, number) => [
      field.sourceString,
      { over: Number(number.sourceString) },
    ],
    Assignment: (field, _to, value) => [field.sourceString, value.text()],
  })
  .addOperation<Rule["when"]>("when", {
    When: (_when, conditions) => record(conditions),
  })
  .addOperation<Rule["then"]>("action", {
    Action_company: (_set, _company, _from, _email) => ({
      companyFromEmail: true,
    }),
    Action_set: (_set, assignments) => ({ set: record(assignments) }),
    Action_normalize: (_normalize, field) => ({
      normalize: field.sourceString,
    }),
    Action_flag: (_flag, field) => ({ flag: field.sourceString }),
  })
  .addOperation<Rule>("rule", {
    Rule: (_rule, id, _on, kind, when, _then, action) => ({
      id: id.sourceString,
      on: kind.sourceString as Rule["on"],
      when: when.children[0]?.when() ?? {},
      then: action.action(),
    }),
  })
  .addOperation<Rule[]>("table", {
    Table_rules: (rules) => rules.children.map((rule) => rule.rule()),
    Table_empty: (_end) => [],
  });

/** The rules in the text, in its order. A mistake throws its line and column. */
export function parseRules(text: string): Rule[] {
  const match = grammar.match(text);
  if (match.failed()) {
    const { lineNum, colNum } = match.getInterval().getLineAndColumn();
    throw new Error(
      `Line ${lineNum}, col ${colNum}: expected ${match.getExpectedText()}.`,
    );
  }
  return semantics(match).table();
}

/** The word as it is, if the language can say it. */
function name(word: string): string {
  if (grammar.match(word, "ident").succeeded()) return word;
  throw new Error(`The rule language can't write the name "${word}".`);
}

/**
 * In quotes. A backslash is doubled only where the parser would read it with
 * the character after it, so the pattern \d prints as "\d".
 */
function quoted(text: string): string {
  const string = `"${text.replace(/\\(?=["\\]|$)|"/g, "\\$&")}"`;
  if (grammar.match(string, "string").succeeded()) return string;
  throw new Error("The rule language can't write a string over 2 lines.");
}

function printCondition([field, condition]: [
  string,
  Rule["when"][string],
]): string {
  if ("missing" in condition) return `${name(field)} is missing`;
  if ("over" in condition) return `${name(field)} over ${condition.over}`;
  return `${name(field)} matches ${quoted(condition.matches)}`;
}

function printAction(then: Rule["then"]): string {
  if ("companyFromEmail" in then) return "set company from email";
  if ("normalize" in then) return `normalize ${name(then.normalize)}`;
  if ("flag" in then) return `flag ${name(then.flag)}`;
  const assignments = Object.entries(then.set);
  if (assignments.length === 0) {
    throw new Error(
      "The rule language can't write an action that does nothing.",
    );
  }
  return `set ${assignments
    .map(([field, value]) => `${name(field)} to ${quoted(value)}`)
    .join(", ")}`;
}

/** The rules as the language, one per line. parseRules reads it back. */
export function printRules(rules: readonly Rule[]): string {
  return rules
    .map(({ id, on, when, then }) => {
      const conditions = Object.entries(when).map(printCondition);
      const condition = conditions.length
        ? ` when ${conditions.join(" and ")}`
        : "";
      return `rule ${name(id)} on ${on}${condition} then ${printAction(then)}\n`;
    })
    .join("");
}
