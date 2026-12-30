# Company brain

What stays true from task to task: the product, the decisions behind it, the customer and the house style. People and coding agents read it. WorkBot's assistant never does: it answers from `content/knowledge/`.

## Index

Read this table, then only the notes your task needs.

| Note                                                             | What it answers                                                            | Reviewed   |
| ---------------------------------------------------------------- | -------------------------------------------------------------------------- | ---------- |
| [product/workbot.md](product/workbot.md)                         | What WorkBot's parts are, who uses each, and what WorkBot does not do      | 2026-12-30 |
| [architecture/decisions.md](architecture/decisions.md)           | What was decided, why, what it costs and what reversing it would take      | 2026-12-30 |
| [architecture/principles.md](architecture/principles.md)         | What a design must pass before it is built, with a test for each principle | 2026-12-28 |
| [customers/fieldstone-supply.md](customers/fieldstone-supply.md) | Who the customer is, its teams and documents, and what it was promised     | 2026-12-23 |
| [style/writing.md](style/writing.md)                             | How WorkBot, its pages and this repository write                           | 2026-12-23 |
| [style/code.md](style/code.md)                                   | The code habits that a linter doesn't check                                | 2026-12-23 |

For how the system works today, read [docs/architecture.md](../docs/architecture.md). For the work itself, read [docs/backlog.md](../docs/backlog.md).

## Retention

- Review each note once a month against the files it links, then update its Reviewed date here.
- A note that goes 90 days without a review moves to `brain/archive/`, and its row leaves the index.
- Decisions are never archived or deleted. A reversed decision stays in place, marked superseded, with a link to the one that replaced it.

## Adding a note

1. Check that no note covers it already. Extend that one if it does.
2. Write one Markdown file in the folder that fits, about one subject, short enough to read whole.
3. Link the file behind every claim taken from code.
4. Add its row to the index, with today's date as Reviewed.

Leave out what belongs to one task (its issue holds that), what the code already says, and anything secret or personal. This repository is public.
