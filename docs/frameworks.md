# One research agent on 3 frameworks

The same research agent runs on LangGraph.js, the Claude Agent SDK and the OpenAI Agents SDK. All 3 share the model, the tools, the instructions and the questions, so the framework is the main difference. Run the comparison with `pnpm frameworks`.

**WorkBot uses none of them in the product.** The research analyst keeps our own loop in [agent.ts](../src/lib/agent.ts), and the web chat keeps the AI SDK's. The Claude Agent SDK stays where it already runs, in `pnpm explain`. This is D14 in [the decisions](../brain/architecture/decisions.md).

## The runs

`pnpm frameworks` on 2026-12-28: 15 runs, one at a time, on Haiku 5.5. None failed, and together they cost $0.03.

| Framework | Topic          | Seconds | Tool calls | Input tokens | Output tokens | Dollars | Findings |
| --------- | -------------- | ------- | ---------- | ------------ | ------------- | ------- | -------- |
| langgraph | refunds        | 8.6     | 9          | 12486        | 1166          | 0.0018  | 4        |
| langgraph | shipping       | 9.5     | 9          | 15498        | 1275          | 0.0022  | 4        |
| langgraph | damaged-orders | 12.0    | 10         | 17816        | 1399          | 0.0025  | 3        |
| langgraph | late-invoices  | 8.9     | 10         | 13937        | 1424          | 0.0021  | 5        |
| langgraph | new-vendors    | 11.5    | 12         | 19986        | 1946          | 0.0030  | 4        |
| claude    | refunds        | 15.7    | 9          | 29054        | 1314          | 0.0018  | 4        |
| claude    | shipping       | 7.7     | 8          | 27324        | 1210          | 0.0015  | 5        |
| claude    | damaged-orders | 8.0     | 8          | 28556        | 1345          | 0.0017  | 4        |
| claude    | late-invoices  | 8.1     | 9          | 30194        | 1328          | 0.0017  | 4        |
| claude    | new-vendors    | 7.8     | 8          | 27654        | 1293          | 0.0016  | 4        |
| openai    | refunds        | 8.7     | 8          | 15031        | 1305          | 0.0022  | 3        |
| openai    | shipping       | 8.7     | 8          | 14320        | 1355          | 0.0021  | 4        |
| openai    | damaged-orders | 7.5     | 6          | 13947        | 1083          | 0.0019  | 2        |
| openai    | late-invoices  | 8.3     | 9          | 16945        | 1348          | 0.0024  | 4        |
| openai    | new-vendors    | 9.8     | 8          | 13331        | 1401          | 0.0020  | 4        |
| langgraph | total          | 50.5    | 50         | 79723        | 7210          | 0.0116  | 20       |
| claude    | total          | 47.3    | 42         | 142782       | 6490          | 0.0083  | 21       |
| openai    | total          | 43.0    | 39         | 73574        | 6492          | 0.0106  | 17       |

Averages per run:

| Framework         | Seconds | Tool calls | Input tokens | Output tokens | Dollars | Findings |
| ----------------- | ------- | ---------- | ------------ | ------------- | ------- | -------- |
| LangGraph.js      | 10.1    | 10.0       | 15945        | 1442          | 0.0023  | 4.0      |
| Claude Agent SDK  | 9.5     | 8.4        | 28556        | 1298          | 0.0017  | 4.2      |
| OpenAI Agents SDK | 8.6     | 7.8        | 14715        | 1298          | 0.0021  | 3.4      |

- **Quality doesn't separate them.** All 15 reports agree with the documents they cite. They were read against those documents once, without a scored eval.
- **Time doesn't either.** Each framework has 5 runs, and one run of 15.7 s accounts for the Claude Agent SDK's average: its other 4 took 7.9 s on average.
- **The Claude Agent SDK reads the most tokens and costs the least.** Input tokens include those read from the prompt cache, at a tenth of the price. The SDK caches its prompt by itself; the other two agents don't use the cache.
- **Tool calls** are calls to the 4 shared tools. The OpenAI agent's handoff isn't counted.
- WorkBot's own loop didn't run on these questions, so the table compares the frameworks with each other, not with it.

## What each one made easier and harder

**LangGraph.js**, [langgraph.ts](../src/lib/frameworks/langgraph.ts), 317 lines

- Easier: resuming. The state is saved in Postgres after each node. A run killed with `kill -9` after 4 findings went on to write its report from them, without repeating a search. The order of the steps is explicit, and a scripted model tests it.
- Harder: everything the state needs. Each field has a rule for merging, and only what a node returns survives a kill, so findings go through the state. The model's thinking has to be removed before the write step, because its tools change there. It is the longest of the 3.

**Claude Agent SDK**, [claude.ts](../src/lib/frameworks/claude.ts), 135 lines

- Easier: the loop, the context and the caching come with it. A hook sees each call before it runs, and permissions deny any tool that isn't listed.
- Harder: keeping Claude Code's own world out. The run has to turn off the built-in tools, this repo's settings and the machine's sign-in. Haiku sometimes stopped without a report, so a second hook asks for it once.

**OpenAI Agents SDK**, [openai.ts](../src/lib/frameworks/openai.ts), 188 lines

- Easier: splitting the work. The Researcher hands off to a Writer that has one tool. The guardrail is a plain function: "What is the capital of France?" is refused before any model call.
- Harder: running a Claude model. The adapter is in beta, retries had to be set up by hand, and the handoff has to drop the model's thinking or the API refuses the conversation. Tracing needs an OpenAI key, so it is off.

## Why WorkBot keeps its own loop

1. **WorkBot already has what a framework would add.** `agent.ts` limits the analyst's steps, dollars and time in 215 lines. Inngest already keeps a workflow waiting for a person and resumes it, as [the document approval](../src/inngest/document-approval.ts) does.
2. **The runs show no gain worth a new dependency.** The averages differ by 1.5 s and $0.0006 at most, and the reports are equally correct.

What would change this:

- **An agent that must resume in the middle of its own reasoning**, for example after a person approves one of its tool calls. Inngest resumes between steps, not inside an agent's run. LangGraph.js does, and its checkpoints fit in the Postgres WorkBot already has.
- **An agent that needs Claude Code's hooks and permissions**, as `pnpm explain` does. That is the Claude Agent SDK's place.
- From the OpenAI Agents SDK, the guardrail before the first model call is worth copying. It needs no package.

The 3 agents stay in `src/lib/frameworks/` as a comparison. Their new packages are development dependencies, and nothing in the app imports them.
