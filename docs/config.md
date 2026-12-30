# Config-first design

What changes from customer to customer is configuration. The code reads it, checks it at startup and never repeats it. This page shows how to add a customer, a rule and an entity, and says what isn't built.

## Where things live

| What                                                                      | File                                              | Checked by                                    |
| ------------------------------------------------------------------------- | ------------------------------------------------- | --------------------------------------------- |
| Product defaults: routes per task, how long a page stays fresh            | [content/defaults.json](../content/defaults.json) | [settings.ts](../src/lib/settings.ts)         |
| A customer: names, teams, filing, escalation, knowledge folder, overrides | [content/customers/](../content/customers)        | [customer.ts](../src/lib/customer.ts)         |
| The product's rules                                                       | [content/rules.rules](../content/rules.rules)     | [rules.ts](../src/lib/rules.ts)               |
| A customer's rules                                                        | `<id>.rules`, beside the customer's file          | The same                                      |
| Entities, such as vendors                                                 | [content/entities/](../content/entities)          | [entity-model.ts](../src/lib/entity-model.ts) |

Secrets and what differs per deployment stay in environment variables. A mistake in any of these files stops the app at startup, or fails `pnpm check`, and the message names the field or the line.

## The levels

`resolve` in [settings.ts](../src/lib/settings.ts) is the only place that decides which value wins. Each level goes over the one before:

1. `content/defaults.json`.
2. `settings` in the customer's file. It replaces the default field by field, and routes task by task.
3. `ROUTES` in the environment. Its route goes first for a task, and the others stay behind it as fallbacks.

The rules are read at startup too, but they aren't a level: the product's run first, then the customer's.

**A build serves one customer.** `CUSTOMER` names the file, and unset it is `fieldstone-supply`. [next.config.ts](../next.config.ts) fixes it at build time, because prerendered pages already carry the customer's name. The browser can't read these files, so a Client Component gets the teams and names it shows as props.

## Add a customer

[harbor-dental.json](../content/customers/harbor-dental.json) is a complete example.

1. Copy it to `content/customers/<id>.json`, with an id of lowercase words joined by hyphens. Set the company, the assistant's name, the teams, and the team for each kind of document (`filing`) and for security and HR matters (`escalation`).
2. Write its documents in `content/knowledge-<id>/`, as [the knowledge base's rules](../content/knowledge/AGENTS.md) say, and name that folder in `knowledge`. Each document's owner is one of the customer's teams.
3. List its policies under the folder's name in [policy-slugs.ts](../src/lib/policy-slugs.ts).
4. Optional: `settings` for its own routes, and `content/customers/<id>.rules` for its own rules.
5. Give it a database of its own, then run `CUSTOMER=<id> pnpm build && pnpm start`.

To try it without a database server, set `DATABASE_URL=memory://` for both commands. On 2026-12-30 a Harbor Dental build, started without `CUSTOMER`, served 11 pages with its assistant's name, and none named WorkBot or Fieldstone Supply. No model answered in that trial.

## Add a rule

One rule is one line. This one sends an invoice over 5,000 to a person:

```text
rule invoice-over-5000 on invoice when total over 5000 then flag total
```

[rule-language.ts](../src/lib/rule-language.ts) parses it with [Ohm](https://ohmjs.org/) into the same objects as before, so the engine didn't change. A mistake is reported with its file, line and column. A comment starts with `#`.

```bnf
<table>      ::= <rule>*
<rule>       ::= "rule" <name> "on" <kind> [ "when" <conditions> ] "then" <action>
<kind>       ::= "ticket" | "contact" | "invoice"

<conditions> ::= <condition> ( "and" <condition> )*
<condition>  ::= <name> "matches" <string>
               | <name> "is" "missing"
               | <name> "over" <number>

<action>     ::= "set" "company" "from" "email"
               | "set" <assignment> ( "," <assignment> )*
               | "normalize" <name>
               | "flag" <name>
<assignment> ::= <name> "to" <string>

<name>       ::= <word> - <keyword>
<word>       ::= ( <letter> | <digit> ) ( <letter> | <digit> | "-" | "_" )*
<keyword>    ::= "rule" | "on" | "when" | "and" | "matches" | "is" | "missing"
               | "over" | "then" | "set" | "to" | "from" | "normalize" | "flag"

<string>     ::= '"' <character>* '"'
<character>  ::= '\"' | '\\' | any character except '"' and a line break
<number>     ::= [ "-" ] <digit>+ [ "." <digit>+ ] [ ( "e" | "E" ) [ "+" | "-" ] <digit>+ ]
<letter>     ::= "a" | ... | "z" | "A" | ... | "Z"
<digit>      ::= "0" | ... | "9"
```

In a string, `\"` and `\\` stand for a quote and a backslash. Any other backslash stays, so `"\d"` is the pattern `\d`. The parser is not the only check: ids must be unique, a team must be the customer's, and a rule on an invoice can only flag a field.

**By hand:** add the line to `content/rules.rules` for every customer, or to the customer's own file. A rule that names a team belongs in the customer's file.

**With a model:** `pnpm rule "<what the rule should do>"` asks for one line.

1. The model gets the grammar, the fields of each kind, the customer's teams and the rules so far.
2. A line that doesn't parse, repeats an id, or names an unknown team or field goes back once, with the error.
3. A dry run applies the rule alone to at most 100 stored records and lists what it would change. Nothing is written.
4. With `--approve`, it asks for a yes after showing the effect, then adds the line to the customer's file. Commit it like any other change.

`ticket-building-faults` in [fieldstone-supply.rules](../content/customers/fieldstone-supply.rules) came this way on 2026-12-30. Haiku wrote it on the first try, the dry run changed 1 of 58 tickets, and a person approved it. That run used a throwaway script on a Claude Code sign-in, which called the same functions. `pnpm rule` and its live test haven't run against the API, because it had no credit.

## Add an entity

1. Describe it in `content/entities/<name>.json`, with the file named after `name`. [location.json](../content/entities/location.json) is an example.
2. Run `pnpm generate`.
3. Commit the description and the generated files together.

It writes the table, a module with the schemas and queries, the API route with its types and a test, and the page with its form and action. A field is `text`, `email`, `number` or `choice`, and may be `required` or have `max`, `multiline`, `options` or a `default`.

`access` decides the address. `employee` gives `/admin/<plural>` and `/api/admin/<plural>`, and `customer` gives `/<plural>` and `/api/<plural>`.

| Entity   | Description | Generated            |
| -------- | ----------- | -------------------- |
| Vendor   | 17 lines    | 461 lines in 7 files |
| Location | 17 lines    | 456 lines in 7 files |

The generator took 970 lines by hand: the model, the generator and its command. A new field on a request touches 18 files, as [the audit](architecture.md) counted. On a generated entity you edit 1.

- **Never edit a generated file.** `pnpm generate:check`, part of `pnpm check`, fails when a file differs from its description. Change the description, or the template in [entity-generator.ts](../src/lib/entity-generator.ts).
- **To change how a field looks,** edit [entity-field.tsx](../src/components/entity-field.tsx), which every form uses.
- **A field added after release needs an `alter table` by hand,** at the end of [schema.ts](../src/lib/schema.ts). The generated statement only creates a table that is missing.

## The check as a task graph

`pnpm check` runs 10 tasks through [Turborepo](https://turborepo.dev/docs), as [turbo.json](../turbo.json) lists them: 6 for the app and 4 for the public site. A task whose files and variables haven't changed is restored instead of run. CI keeps the results from one run to the next.

| Run                   | Time on 2026-12-30 |
| --------------------- | ------------------ |
| Cold, every task run  | 37.4 s             |
| Warm, nothing changed | 0.09 s             |

The cold run had the compiler cache of Next.js warm. The machine has 10 cores.

- **The build waits for the type check.** `next build` clears the `.next` folder that the type check reads.
- **A variable that the app reads must be in `turbo.json`.** Turborepo hides the others from the build, and wouldn't rebuild when one changes. Another `CUSTOMER` reruns only the app's tests and build.
- **Run one full check at a time on a machine.** Several at once made database tests pass their 5 second limit. CI runs its tasks one by one for the same reason, so there the gain is only what the cache restores.

## The layout for a second app

One deployable is still the decision (D17), so there is no `apps/` and `packages/` split. A package with one reader is only a folder with more setup.

Move when a second app needs this code, such as an API or workers deployed on their own, or when a second reader needs `src/lib`. The public site doesn't count, because it shares no code. The layout then is:

- `apps/web`, `apps/api` and `apps/workers`: the pages, the routes and the Inngest functions.
- `packages/schemas`, `packages/config`, `packages/agent` and `packages/integrations`: from `src/lib`.
- One lockfile, one type check and one CI, and an `AGENTS.md` per package. The tasks in `turbo.json` move from the root to the packages.

## What isn't built

- **Sign-in.** Anyone can read and add vendors and locations until Day 30 adds the check.
- **Two customers in one deployment or database.** Rows and the search index don't say whose they are.
- **User preferences,** the level after the environment, because there are no users yet.
- **An editor for these files.** A change is a commit and a build.
- **A measured answer from Harbor Dental's assistant.** The evals cover Fieldstone Supply only.
