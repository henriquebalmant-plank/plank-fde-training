# Knowledge base

One document per file: `<section>/<slug>.md`, where the slug is lowercase words joined by hyphens (`remote-work`). `src/lib/knowledge.ts` reads them; a file whose name is not a slug, such as this one or `CLAUDE.md`, is skipped.

## Sections

- `policies`: company rules, limits and approvals. Each one is also a page at `/policies/<slug>`.
- `manuals`: how to use the equipment and systems staff work with, such as scanners, forklifts and label printers.
- `it`: accounts, VPN, devices and access.
- `faq`: questions customers ask about orders, deliveries, returns and billing.
- `people`: HR guides, such as reviews, benefits and learning.

`faq` and `policies` are public in the web chat: put nothing internal in `faq`.

## Front matter

YAML only, with exactly `title`, `owner` (one of `TEAMS` in `src/lib/teams.ts`, from the customer's file) and `updated` (`YYYY-MM-DD`). Policies also need `summary` (one sentence). Bad front matter throws an error that names the file.

## Body

- Markdown, 3–6 `##` sections, each opening with a short introduction. Plain language. No real companies, people, addresses or phone numbers.
- Each heading must stand on its own, because headings are what search returns: "Resetting a frozen scanner", not "Reset". Don't repeat a heading within a document.
- Never contradict a policy's figures.

## Adding or renaming a policy

Also update `POLICY_SLUGS` in `src/lib/policy-slugs.ts`, or Proxy answers 404 for it; `pnpm test` fails until the list matches the files.
