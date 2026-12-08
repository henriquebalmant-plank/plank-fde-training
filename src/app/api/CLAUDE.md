# API routes

- A route is a folder with `route.ts` (handlers), `types.ts` (Zod schemas for every input and response: the contract) and `route.test.ts`. Scaffold one with `/api-route <name> [methods]`.
- Handlers parse input, call `src/lib`, and map the result to a status. Business logic and storage stay in `src/lib`.
- Statuses: 200/201 success; 400 `{ error, fieldErrors? }` for invalid input (from `z.flattenError`, never raw Zod issues); 404 unknown resource; 409 conflict; 413 body too large. Let unexpected errors throw (500).
- A GET that must answer per request calls `await connection()` first. A handler that changes state notes "public by design" until sign-in exists (WB-21).
- Tests call the exported handlers with `new Request(...)` and parse every response through its schema in `types.ts`.
