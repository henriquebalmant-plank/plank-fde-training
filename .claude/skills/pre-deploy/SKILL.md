---
name: pre-deploy
description: Run the checks before a deploy (type check, tests, console.log search, required environment variables) and report a pass or fail table.
disable-model-invocation: true
allowed-tools: Bash(pnpm typecheck), Bash(pnpm test), Bash(grep -rn console.log src), Bash(node .claude/skills/pre-deploy/check-env.mjs)
---

The four checks below already ran; their output is shown under each heading. Do not run anything else.

## 1. Type check (`tsc --noEmit`)

!`pnpm typecheck`

## 2. Tests

!`pnpm test`

## 3. console.log in src/

!`grep -rn console.log src`

## 4. Required environment variables (named in .env.example)

!`node .claude/skills/pre-deploy/check-env.mjs`

## Your answer

Decide each check from its output only:

- **Type check** fails on any `error TS` line or a failed command; otherwise it passes.
- **Tests** fail if any test failed or the command failed; otherwise they pass. Quote the passed/total counts.
- **console.log** fails if the search printed any line; quote each `file:line`. Empty output passes.
- **Environment** fails if the script printed `RESULT: FAIL`; name the missing variables. Optional variables that are unset do not fail it.

Reply with only a Markdown table with the columns Check, Result (PASS or FAIL) and Details, then one line: `Verdict: READY TO DEPLOY` if all four pass, otherwise `Verdict: NOT READY` followed by what to fix. Nothing else.
