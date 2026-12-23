# Brief A: a support platform for an e-commerce company

The client gets 10,000 support tickets a day and wants 80% of replies automated with quality held. They have a product catalog, an order system and a knowledge base.

Quality means two numbers per kind of ticket: a mean judge score of at least 0.9, and fewer than 1 wrong reply in 100 when people audit what was sent.

Numbers marked (A) are assumptions. Week 1 replaces them with the client's own. The [appendix](#appendix-the-numbers) shows the arithmetic.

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

Returns and address changes get their own rules in the same file. An action without a rule goes to a person. Address changes aren't a kind of ticket yet: week 1 measures their share, and until they have a bar a person sends those replies.

The confidence is the resolver's own score, from 0 to 1. A model's score means nothing until it is checked against results, so a bar opens per kind only after:

- a mean judge score of at least 0.9 on 50 golden cases of that kind, and
- 300 drafts above the bar, checked by people, with none wrong. No errors in 300 gives 95% confidence that the error rate is under 1%.

One wrong draft means a higher bar and 300 new drafts. Once a kind is open, support agents audit 20 of its sent replies a day (A), about 20 minutes. If 3 of the latest 300 checked are wrong, which is 1%, the kind's bar goes back to `null` the same day.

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

## 2. Feature proposal

The goal is 80% of replies automated with quality held. The pain is felt by support agents, who answer the same few questions all day, and by customers, who wait behind them.

| Feature                                                                             | Impact                           | Effort | Lands         | Automated by then (A) |
| ----------------------------------------------------------------------------------- | -------------------------------- | ------ | ------------- | --------------------- |
| **1. Triage.** Names each ticket's kind and routes it                               | Medium: no sorting by hand       | Low    | Week 1        | 0%                    |
| **2. Drafts with sources.** A reply ready to edit in the help desk                  | High: agents edit, not write     | Medium | Week 2        | 0%                    |
| **3. Automatic replies.** One kind at a time, order status first                    | High: the 80% comes from here    | Medium | Week 3        | 31.5%                 |
| **4. Refunds and returns.** Small ones run by the rules, the rest wait for a person | High: opens kinds with an action | High   | Weeks 5 and 6 | 72%                   |
| **5. Nightly learning.** Edits become golden cases, gaps reach the article owner    | Medium: keeps quality up         | Medium | Week 8        | 72%, then toward 80%  |

**The MVP is features 1 to 3, in 3 weeks.** By the end of week 3, order status answers itself if it has earned its bar: about 3,150 replies a day. Until feature 5 lands, the team picks golden cases and runs the judge by hand.

**Cost:** $96 a day to answer 10,000 tickets, about $130 with checks and retries, and a daily budget of $250 where model calls stop. This is model cost only. We price the help desk, workflow engine, database and hosting in week 1.

| We promise                                                             | We say up front                                                                              |
| ---------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| In weeks 1 and 2, a person sends every reply                           | 80% is a target, not a date. Each kind opens when its scores allow, so these weeks can slip. |
| A kind opens only at a judge score of 0.9 and 300 drafts with no error | The model will be wrong sometimes. Under 1% of 8,000 replies can still be close to 80 a day. |
| Any kind can be switched off the same day                              | Refunds need written rules. Without them, a person approves every one.                       |
| Model spend stops at the budget, and tickets then go to people         | Answers are only as good as the articles, so the knowledge base needs an owner.              |

**The system never does these alone:** answer a complaint, refund more than $50 (A), refund past $20,000 in a day (A), send a reply without a source or under its bar, or show an order to someone who doesn't match the account.

**The client provides:**

- Before week 1: API access to the help desk, order system and catalog, an export of past tickets with replies, and privacy terms that cover the model provider.
- In week 1: an owner for the knowledge base, and a support lead who can decide.
- From week 2: 300 drafts checked per kind, about 5 hours at a minute each (A), and again after a wrong one. Then 20 sent replies a day per open kind.
- Before week 5: the return and refund rules and limits in writing.
- Before week 6: a way to issue refunds through the order system.

## 3. Pitch

5 minutes, to the founder.

### 1. The problem (0:00 to 0:45, 45 seconds)

> You get 10,000 tickets a day. That is 7 a minute, all day and all night, and maybe 35 a minute at your peak. Most of them ask a few things: where is my order, does this fit, how do I send it back. Your team types those answers again and again, while the customer with a real problem waits in the same line. You asked us to automate 80% of replies and keep the quality. We go there one kind of ticket at a time, and you see the quality number before each one starts.

### 2. What you get (0:45 to 1:30, 45 seconds)

> In week 1, every ticket is sorted by kind, and you see your real mix. In week 2, your agents open a ticket and find a draft with its sources. They edit it and send it. Nothing goes out by itself. In week 3, order status starts answering on its own, if it has passed the test. If order status is a third of your tickets, that is about 3,000 replies a day your team no longer writes. Your team stays in the help desk they use now.

### 3. How it works (1:30 to 2:45, 75 seconds)

> A ticket comes in, and a small, cheap model names its kind. That takes away the sorting. Then an agent looks up the order and your articles and writes a reply. That takes away the typing. Then comes the part that protects you, and it is ordinary code, not AI. Each kind of ticket has a bar. Below the bar, the reply goes to your team, not to the customer. That is what keeps wrong answers down.
>
> Refunds work the same way. The AI can only suggest one. Code checks that the order is theirs, works out the amount and applies your limit. Above $50, one of your people says yes first. No message from a customer can talk it past that rule.
>
> Every night, we grade a tenth of the day's drafts. When your agents fix a draft, that fix can become a test the system has to pass from then on. So the bar rests on your team's own judgment, not on ours.

### 4. What it won't do (2:45 to 3:30, 45 seconds)

> It won't answer complaints. Those always go to a person. It won't make large refunds alone, and it won't send an answer it has no source for. It will also be wrong sometimes. Our limit is under 1 in 100, and at 8,000 replies a day that can still be up to 80. So we check every day, and if a kind slips, we switch that kind off the same day. That is also why I won't promise 80% on day one. I would be promising replies nobody has checked.

### 5. Time and cost (3:30 to 4:30, 60 seconds)

> The first version takes 3 weeks with 2 engineers. Refunds come in week 6 and the nightly learning in week 8. On our estimates, the common kinds bring you to about 72% by then. The last 8 points come from tickets with several questions in one, and those take longer.
>
> Answering all 10,000 tickets costs about $96 a day in AI models. That is about a cent a ticket. With checks and retries it is about $130. We set the budget at $250, and the system stops there by itself. Your tickets then go to your team, as they do today. Your help desk, hosting and database are separate, and we price those with you in week 1.

### 6. The ask (4:30 to 5:00, 30 seconds)

> I need 5 things from you. Access to your help desk, order system and catalog, with your past tickets. One support lead who can decide. An owner for your knowledge base. About 5 hours from your agents to check drafts for each kind. And your return and refund rules in writing before week 5. If we have access by Monday, you see your ticket mix by Friday. Can we start?

### Questions to expect

**Why not 80% on day one?**
Nobody has scored the replies yet. Each kind needs 300 checked drafts with none wrong before it sends.

**What if it gives a customer a wrong answer?**
The ticket and the reply are still in your help desk, so your team can correct it. We keep the sources and the score behind every reply. If a kind reaches 1% wrong in the audit, it stops the same day.

**Can someone trick it into a refund?**
They can trick the model, but the model can't move money. Code checks the owner, the window, the amount and the limit. The worst case in a day is the daily total you set.

**What if the cost goes up?**
Hard tickets drive it. Each extra 10% of hard tickets adds about $52 a day. At $250 the model calls stop.

**What if the AI provider goes down?**
Common tickets move to the larger model. That costs about 2 cents a ticket instead of a tenth of a cent. An outage of a few hours fits the budget. A whole day would cost more than $250, so the model calls would stop first and the rest would go to your team. If both models are down, tickets wait for your team in the help desk.

**Does this replace my support team?**
It replaces the repeated answers. You still need people for complaints, approvals, checks and everything under the bar. How you use the hours is your decision.

**Why not turn on the AI in our help desk?**
Try it on the same golden cases. If it scores 0.9 on your tickets and keeps your refund rules, buy it. The golden cases are yours either way.

**What happens to customer data?**
Tickets stay in your help desk and orders in your system. We store drafts, scores and decisions in one database. The model provider receives the ticket and the order details it needs to answer, so your privacy terms must cover that before week 1.

**What would make this fail?**
Late access to the order system, articles that are out of date, or no one with time to check drafts. Each one delays the kinds that depend on it.

## Appendix: the numbers

### Cost a day

Prices per million tokens, from `src/lib/providers.ts`: small is $0.10 in and $0.50 out, large is $2 in and $10 out. Volumes and token counts are assumptions.

| Model calls at 10,000 tickets a day                              | Dollars a day |
| ---------------------------------------------------------------- | ------------- |
| 8,000 common tickets, 3 small calls of 2,000 in and 300 out      | 8.40          |
| 2,000 hard tickets, 4 large calls of 3,000 in and 500 out        | 88.00         |
| **Answering tickets**, $0.0096 each                              | **96.40**     |
| Triage of the 2,000 hard tickets, 1 small call each              | 0.70          |
| Actor on 2,500 refunds and returns, 2 small calls each           | 1.75          |
| Judge on 1,000 drafts, 1 large call each of 3,000 in and 500 out | 11.00         |
| Retries, 5% of the lines above                                   | 5.49          |
| Cache writes, 25% more on all input, retries included            | 15.80         |
| **Expected total, with cache writes at their highest**           | **131.14**    |

A common ticket costs $0.00105 and a hard one $0.044. The hard tickets are 91% of the $96.40, so their share is the number to watch: each extra 10% adds about $52 a day, and the $250 budget holds until about 43% are hard.

### Tickets by kind

The shares are assumptions until week 1 measures them. Each common kind assumes 90% of its tickets clear the bar.

| Kind               | Share | Opens        | Adds  | Total |
| ------------------ | ----- | ------------ | ----- | ----- |
| Order status       | 35%   | Week 3       | 31.5% | 31.5% |
| Product questions  | 20%   | Week 4       | 18%   | 49.5% |
| Return or exchange | 15%   | Week 5       | 13.5% | 63%   |
| Refunds            | 10%   | Week 6       | 9%    | 72%   |
| Multi-issue        | 12%   | After week 8 | 8%    | 80%   |
| Complaints         | 8%    | Never        | 0%    | 80%   |

Multi-issue adds 8% only if two thirds of those tickets clear the bar. In week 5 the system answers return questions. It creates returns itself from week 6.
