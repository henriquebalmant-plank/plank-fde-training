# Brief A: a support platform for an e-commerce company

The client gets 10,000 support tickets a day and wants 80% of replies automated with quality held. They have a product catalog, an order system and a knowledge base.

Quality means two numbers per kind of ticket: a mean judge score of at least 0.9, and fewer than 1 wrong reply in 100 when people audit what was sent.

Numbers marked (A) are assumptions. Week 1 replaces them with the client's own.

## 1. Architecture

One agent answers tickets from the client's own data. Code decides whether the answer goes to the customer, and code moves the money. Everything the system isn't sure of goes to a person in the help desk the team already uses.

### Workflows

- **Resolve.** Starts on each new ticket. Triage names its kind, the resolver drafts a reply with its sources, and the actor proposes an action if one is needed. Code checks the confidence bar, then the policy, runs the action and sends the reply.
- **Escalate.** Starts when code stops a ticket. It leaves an internal note in the help desk with the draft, the sources and the reason, and waits for a person. An approval resumes the ticket where it stopped. After 4 hours without an answer (A) it tells the support lead. Silence is never an approval.
- **Learn.** Runs every night. The judge scores 10% of the day's drafts. Replies that people edited become candidate golden cases, with names removed, and a support lead accepts or rejects each one. Questions with no source go to the owner of the knowledge base.

```mermaid
flowchart TD
  customer([Customer]) <--> desk[Help desk]
  desk -->|new ticket| queue[Workflow engine: queue, retries, waits]

  subgraph resolve[Resolve]
    triage[Triage agent] --> resolver[Resolver agent]
    resolver -->|action needed| actor[Actor agent]
    resolver --> bar{Code: over the bar for this kind?}
    actor -->|proposal| bar
    bar -->|yes, with an action| policy{Code: refund rules and limit}
    policy -->|allowed| run[Code: run the action once]
  end

  queue --> triage
  bar -->|yes, reply only| send[Code: send the reply]
  run --> send
  send --> desk

  subgraph escalate[Escalate]
    person[Support agent in the help desk]
  end

  bar -->|no| person
  policy -->|over the limit or outside the rules| person
  person -->|approves the action| run
  person -->|edits and sends| desk

  subgraph learn[Learn, every night]
    judge[Judge agent] --> golden[(Golden cases)]
  end

  db[(Postgres: drafts, decisions, traces)] --> judge
  person -.->|edits| golden
  golden -.->|scores set the bar, by pull request| bar

  resolver -.->|read| kb[(Knowledge index)]
  resolver -.->|read| orders[(Order system and catalog)]
  run -->|write| orders
```

### Agents

Small is `claude-haiku-5-5` and large is `claude-sonnet-5-5`, the ids and prices in `src/lib/providers.ts`.

| Agent    | Model                                               | Tools                                                                           | Limits                                                                                                 |
| -------- | --------------------------------------------------- | ------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| Triage   | Small                                               | None                                                                            | 1 call. Returns a kind from a fixed list. An unknown kind goes to a person.                            |
| Resolver | Small. Large for complaints and multi-issue tickets | `search_knowledge`, `get_order`, `get_product`. All read only                   | 4 calls on small, 6 on large. A reply without a source goes to a person.                               |
| Actor    | Small                                               | `propose_refund`, `propose_return`, `propose_address_change`. Each only records | 2 calls, 1 proposal per ticket. It names the order lines and the reason. Code works out the amount.    |
| Judge    | Large                                               | None                                                                            | 1 call per sampled draft. It never sees a ticket before the reply is decided, so it can't approve one. |

A tool never takes a customer id from the model. Code binds each tool to the customer who sent the ticket, so text in a ticket can't open another customer's order. If the sender doesn't match an account, the resolver gets no order tool.

### Rules that live in code

No prompt holds these values, so no ticket can talk the system past them. They sit in one typed file. A change is a pull request that the support lead approves, and tests cover every rule.

```ts
export const policy = {
  refund: {
    windowDays: 30, // (A) from delivery
    approvalLimit: 50, // (A) dollars; a person approves anything above
    // (A) dollars across all customers; then a person approves the rest.
    // A normal day is 500 refunds of $30, or $15,000.
    dailyTotal: 20_000,
  },
  // The lowest confidence that sends without a person. null: a person always sends.
  // Every kind starts at null. These are the values we expect after rollout (A).
  bars: {
    order_status: 0.8,
    product_question: 0.85,
    return_or_exchange: 0.85,
    refund: 0.9,
    multi_issue: 0.95,
    complaint: null, // stays null
  },
};
```

A refund runs only when all of these hold:

- The order belongs to the sender and is inside the window.
- The amount, computed from the order lines, is no more than what was paid less what was already refunded.
- It is within the approval limit and the daily total. A person can approve above either one. The first two checks run again after an approval, and nobody can skip them here.

Returns and address changes get their own rules in the same file. An action without a rule goes to a person.

The confidence is the resolver's own score, from 0 to 1. A model's score means nothing until it is checked against results, so a bar opens per kind only after:

- a mean judge score of at least 0.9 on 50 golden cases of that kind, and
- 300 drafts above the bar, checked by people, with none wrong. No errors in 300 gives 95% confidence that the error rate is under 1%.

One wrong draft means a higher bar and 300 new drafts. If a later audit finds 1% or more wrong, the kind's bar goes back to `null` the same day.

### Data, and why it lives there

| Data                                          | Where                                 | Why                                                                                      |
| --------------------------------------------- | ------------------------------------- | ---------------------------------------------------------------------------------------- |
| Tickets, replies, customer history            | Help desk                             | People work there. A second copy would drift.                                            |
| Orders, payments, catalog                     | Client's systems, read on each ticket | Order status goes stale in minutes. Refunds need one source of truth.                    |
| Knowledge base articles                       | Client's knowledge base               | Its owner keeps editing it there.                                                        |
| Search index of the articles                  | Postgres with pgvector                | Can be rebuilt from the articles at any time. One database to run.                       |
| Drafts, scores, decisions, action log, traces | Postgres                              | One query shows why a reply was sent. A unique key per action stops a second refund.     |
| Golden cases, prompt versions                 | Postgres                              | This is the client's own record of a good reply. It stays with them if a vendor changes. |
| Refund rules, approval limit, confidence bars | Code                                  | Reviewed, tested and versioned.                                                          |
| Workflow state                                | Workflow engine                       | It holds ids and decisions only, never ticket text.                                      |

### Technology: build or buy

Buy what every shop needs. Build what makes this shop's support its own.

| Part                                | Call  | Choice                                                                                      |
| ----------------------------------- | ----- | ------------------------------------------------------------------------------------------- |
| Help desk                           | Keep  | The client's own. It has the agents' history and habits, and a kind can be paused there.    |
| Workflow engine                     | Buy   | Inngest. WorkBot's document approval already retries, waits for a person and resumes on it. |
| Models                              | Buy   | Anthropic, two sizes, through the AI SDK.                                                   |
| Database                            | Buy   | Hosted Postgres with pgvector.                                                              |
| App, policy, connections            | Build | Next.js and TypeScript, as in WorkBot.                                                      |
| Golden cases, judge, traces, alerts | Build | Extends WorkBot's `pnpm eval`, traces and hourly watch.                                     |

### Why this shape

| Question        | This client                                                     | Decision                                                                        |
| --------------- | --------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| Task complexity | Short tickets, few steps                                        | One agent with tools answers. The actor is apart only because it touches money. |
| Team size       | 2 engineers (A)                                                 | One app, one database, one engine. No services to run between them.             |
| Scale           | 7 tickets a minute on average, 35 at a peak of 5 times that (A) | A queue, with 20 tickets in progress at once.                                   |
| Latency         | An automatic reply in about a minute                            | The small model goes first. The judge runs later, outside the customer's wait.  |

20 at once covers the peak. A common ticket takes 3 calls of 4 seconds and a hard one 4 calls of 10 seconds (A). With 80% common, that averages 17.6 seconds, so 35 tickets a minute keeps about 10 in progress.

### When something fails

- **A model is down or slow.** 3 retries, then a circuit breaker opens for that model. Small falls back to large. Large falls back to a person, not to small, because it handles the hard tickets.
- **The order system is down.** Tickets that need an order go to a person. Product questions carry on.
- **A step runs twice.** Each send and each action has a key made from the ticket and message ids, stored before it runs. A retry whose outcome is unknown first asks the other system what happened. If that can't be told, a person checks.
- **Spend reaches the daily budget.** Model calls stop and new tickets go to people without a draft. The amount is in section 2.
- **The whole platform is down.** Tickets stay in the help desk, where people answer them as they do today.

### Tradeoffs

- **Slower start for fewer wrong replies.** Every kind starts closed, so automation ramps up kind by kind. Opening everything on day one would send replies nobody has scored.
- **80% needs more than the easy tickets.** If 80% of tickets are common kinds (A) and 90% of those clear the bar (A), that is 72%. Complaints always go to a person. If they are 8% of tickets and multi-issue 12% (A), the last 8 points need two thirds of the multi-issue tickets to clear the bar too.
- **Search instead of a research agent.** The resolver reads the 5 best sections. In WorkBot's comparison both got 9 of 10 right, and the agent cost 6.7 times as much ([results](../retrieval-comparison.md)). 10 questions is a small test, so week 1 repeats it on the client's articles.
- **A second agent for actions.** It adds up to 2 small calls to tickets that need one. In return, nothing in the resolver's prompt or tools can start a refund.
- **Sampled judging.** Scoring 10% at night costs less and adds no wait, but a wrong reply is found the next day, after it was sent. The bar is what protects the customer in the moment.
- **Tied to two vendors.** Changing the workflow engine means rewriting 3 workflows. Changing the models means running the golden cases again and setting new bars. The data and the rules stay.
