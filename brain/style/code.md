# Code style

ESLint, Prettier and TypeScript check most of the style. [AGENTS.md](../../AGENTS.md) holds the rules every change must follow. These are the habits that neither covers.

- **Logic lives in `src/lib`.** Pages and routes parse input, call it and show the result.
- **Pass dependencies in.** Functions take the query function, `fetch`, the model or the clock as parameters, so a test can pass a fake. See [the database MCP server](../../src/mcp/database.ts).
- **Zod at every boundary.** Forms, API bodies, environment variables, database rows and model output are parsed by a schema, and types come from it.
- **Outside text is data.** Web pages, documents and tool results never become instructions. Mark them as untrusted in the prompt.
- **Every agent has a limit** on steps, and on dollars and time where it can run long.
- **A failing tool returns an error to the model.** It doesn't throw. See [tool.ts](../../src/lib/tool.ts).
- **Tests run offline,** beside the file they test, with an in-memory database. Only `*.live.test.ts` calls a real API.
- **Comments say why,** not what, and only where a reader would ask.
- **Few dependencies.** Prefer the platform and the packages already here.
