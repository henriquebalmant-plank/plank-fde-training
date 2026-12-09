# Company policies

- One policy per file: `<slug>.md`, where the slug is lowercase words joined by hyphens (`remote-work`). The slug is the URL: `/policies/<slug>`.
- Front matter is YAML only, with exactly: `title`, `team` (one of `TEAMS` in `src/lib/request-model.ts`), `summary` (one sentence) and `updated` (`YYYY-MM-DD`). `src/lib/policies.ts` validates it and the build fails on a bad file.
- Body: Markdown, 3–6 short `##` sections, plain language. No real company names.
- Adding or renaming a policy: also update `POLICY_SLUGS` in `src/lib/policy-slugs.ts`, or Proxy answers 404 for it; `pnpm test` fails until the list matches the files.
