---
name: api-route
description: Create a Next.js API route handler under src/app/api with Zod-validated input, request and response types, correct error status codes, and tests. Use when asked to add an API endpoint.
argument-hint: <name> [methods]
---

Create an API route from these arguments: `$ARGUMENTS`. The first word is the route name, written `<name>` below; any further words are HTTP methods (GET, POST, PUT, PATCH, DELETE). With no methods, create GET only.

## Context

Existing routes:

!`find src/app/api -name route.ts`

## Steps

1. Check the route name: it must match `^[a-z0-9][a-z0-9-]*$` (lowercase letters, digits and hyphens). If it does not, stop and say so, because the name becomes a folder path and part of shell commands. Then read `AGENTS.md`, then `src/app/api/health/route.ts` as the pattern for a route in this project, and `node_modules/next/dist/docs/app/api-reference/file-conventions/route.md` for this Next.js version's route handler API. If `src/app/api/<name>/` already exists, stop and say so.
2. Write `src/app/api/<name>/types.ts`:
   - For each method, a Zod schema for its input (`<Method>RequestSchema`: the JSON body for POST, PUT and PATCH; the query string for GET and DELETE, where every value arrives as a string, so use `z.coerce.number()` for numbers and `z.stringbool()` for booleans; never `z.coerce.boolean()`, which turns `"false"` into `true`) and for its success response (`<Method>ResponseSchema`), with `import { z } from "zod"`.
   - Export the inferred types: `export type <Method>Request = z.infer<typeof <Method>RequestSchema>`, and the same for responses.
   - An `ErrorResponseSchema` and type: `{ error: string; fieldErrors?: Record<string, string[]> }`.
   - Client code must import from this file with `import type` only, so Zod stays out of the browser bundle.
3. Write `src/app/api/<name>/route.ts` with one exported async function per method, taking `request: Request`:
   - Follow `src/app/api/AGENTS.md`. Read the input: `await request.json()` for a body (an unparseable body is invalid input), or `Object.fromEntries(new URL(request.url).searchParams)` for a query string (it keeps only the last value of a repeated key; use `searchParams.getAll` for array fields). Validate with `safeParse`.
   - Answer with `Response.json(...)` and these statuses: **400** with `{ error, fieldErrors }` for invalid input (`z.flattenError(error).fieldErrors`; never return raw Zod issues, which reveal the schema), **404** when the resource the request names does not exist, **409** when the request conflicts with the current state (a duplicate, or a stale version). Return 404 and 409 only where the route has such a resource or state; an echo or calculation route has neither. Let unexpected errors throw, so Next.js answers 500.
   - Type each success body as the inferred response type.
   - Authorization: a method that changes state (POST, PUT, PATCH, DELETE) must check who is calling before it acts. This project has no auth yet; until it does, mark such a route public by design with a comment at the top of `route.ts`, and say so in your summary.
   - Never read `process.env` here; import from `@/lib/config` if the route needs configuration.
4. Write `src/app/api/<name>/route.test.ts`: import the handlers and call them directly with `new Request("http://localhost/api/<name>", ...)`. One test per method for the success case (status and body), plus one test with invalid input that expects 400 and `fieldErrors`. Parse every response body through its schema from `types.ts`.
5. Run `pnpm exec prettier --write src/app/api/<name>`, then `pnpm exec vitest run src/app/api/<name>` and `pnpm typecheck`. Fix anything that fails.

Finish with the paths you created and the test result, nothing else.
