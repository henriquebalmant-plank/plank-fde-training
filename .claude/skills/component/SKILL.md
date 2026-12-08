---
name: component
description: Create a React component in src/components with a render test beside it, matching this project's existing component patterns. Use when asked to add a new shared component.
argument-hint: <Name>
---

Create the component `$ARGUMENTS`.

## Context

Components that exist today:

!`ls src/components src/components/ui`

## Steps

1. Read `AGENTS.md` (the conventions; `CLAUDE.md` points to it). Then read `src/components/site-header.tsx` and `src/components/site-header.test.tsx`. They are the pattern to match: copy their structure, import style and formatting rather than inventing your own.
2. Turn the name into kebab-case for the file and PascalCase for the component. For `Notice`, that is `src/components/notice.tsx` exporting `function Notice`. For `StatusCard`, it is `src/components/status-card.tsx` exporting `function StatusCard`. If the file already exists, stop and say so.
3. Write `src/components/<kebab-name>.tsx`:
   - A named export, no default export, typed props when it takes any.
   - A Server Component: no `"use client"` unless the request needs state, effects, event handlers or browser APIs.
   - Build from the shadcn/ui primitives listed above in `src/components/ui/` (import them with `@/components/ui/...`) and Tailwind classes. Do not edit the files in `src/components/ui/`.
   - Never read `process.env`; take values from `@/lib/config` or as props.
4. Write `src/components/<kebab-name>.test.tsx` beside it, in the same shape as `site-header.test.tsx`: render with `renderToStaticMarkup` from `react-dom/server` and assert on text or attributes the markup must contain. One basic render test is enough.
5. Barrel files: this project imports components by path and has no `index.ts` files that re-export a folder, so skip this step. Only if `src/components/index.ts` exists, add `export { <Name> } from "./<kebab-name>";` to it in alphabetical order.
6. Run `pnpm exec prettier --write` on both files, then `pnpm exec vitest run src/components/<kebab-name>.test.tsx` and `pnpm lint`. Fix anything that fails.

Finish with the paths you created and the test result, nothing else.
