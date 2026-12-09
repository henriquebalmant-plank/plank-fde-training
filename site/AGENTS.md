# AGENTS.md

The public marketing site for WorkBot: the pnpm workspace package `workbot-site`, a second Next.js 16 app (App Router, React 19, TypeScript, Tailwind CSS 4) beside the WorkBot app at the repo root. It serves on port 3001; the app stays on 3000. Follow the root `AGENTS.md` rules here too (Server Components by default, `@/` imports, only `src/lib/config.ts` reads `process.env`). It has no shadcn/ui.

## Commands

Run from `site/`, or from the root with `pnpm --filter workbot-site <script>`.

| Command          | What it does                                    |
| ---------------- | ----------------------------------------------- |
| `pnpm dev`       | Start the dev server at http://localhost:3001   |
| `pnpm start`     | Serve the production build on port 3001         |
| `pnpm check`     | Lint, typecheck, test, build                    |
| `pnpm lint`      | ESLint, failing on any warning                  |
| `pnpm typecheck` | `next typegen && tsc --noEmit`                  |
| `pnpm test`      | Vitest, once. Tests sit beside their file       |
| `pnpm build`     | Production build                                |

The root `pnpm check` runs this check last, and the root Prettier formats `site/` (`pnpm format` at the root). Dependencies install from the root: `pnpm install` there; the root `pnpm-lock.yaml` is the only lockfile.

## Environment

`WORKBOT_APP_URL` is the URL of the app the site links to (default http://localhost:3000). The landing page is prerendered, so the value is fixed when `next build` runs: set it in the build environment of any deploy. Changing it only at runtime has no effect. Document new variables in `site/.env.example`; keep real values in `site/.env.local`.

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->
