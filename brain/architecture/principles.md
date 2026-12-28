# Architecture principles

For a small team whose agents write most of the code. The limit is how much structure the team can hold in its head and change quickly: every layer, service and schema is one more place to change. Each principle has a test. A change that fails one needs a decision in [decisions.md](decisions.md) that says what it costs.

1. **One deployable with modules, not microservices.** Test: can you name the scaling or isolation need that forces the network boundary? If not, it is a module in `src/lib`.
2. **Postgres, not a document database.** Test: does the record's shape come from a model or a customer? Then it is a `jsonb` column. Otherwise it is ordinary columns.
3. **Tools that find and read, not retrieval by default.** Test: has an eval shown that a retrieval pipeline answers better than `find`, `ls`, `cat` and `grep`? If not, don't add one.
4. **Routes, plain functions and queries, not layers.** Test: does a file only pass a call through to another? Then delete it.
5. **One agent with good tools, or a fixed pipeline.** Test: has an eval, on the same questions and judge, shown that a second agent adds more than noise and is worth its price? If not, keep one.
6. **Configuration for what varies.** Test: does a new customer, route or prompt version change only configuration? Logic stays in code: tools, document schemas, workflows and request columns.
7. **Boring technology.** Test: can Postgres, Inngest, Next.js or a library we already have do it? If so, add nothing.

## Four questions for any design

- How many places does adding a field touch?
- What happens when a provider is down?
- Can one engineer run all of it locally?
- Can an agent regenerate this part from configuration?

The answers for WorkBot today are in [the audit](../../docs/architecture.md#audit-against-the-architecture-principles).
