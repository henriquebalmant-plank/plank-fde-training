# Fieldstone Supply

A supplier of tools and equipment that sells online to people and to businesses with trade accounts, and ships from its own warehouse. It is the fictional customer of the course, so nothing here describes a real company.

## Teams

WorkBot routes requests to 5 teams, listed in [request-model.ts](../../src/lib/request-model.ts): engineering, design, operations, finance and people. There is no support team in that list. Support agents work under operations, so customer emails and letters become operations requests, and invoices go to finance.

## Documents

[content/knowledge/](../../content/knowledge) holds its 52 documents in 5 sections. Its [AGENTS.md](../../content/knowledge/AGENTS.md) has the rules for editing them.

| Section                   | Written for | May a customer see it?                      |
| ------------------------- | ----------- | ------------------------------------------- |
| `policies`                | Employees   | Yes, the web chat and the explainer read it |
| `faq`                     | Customers   | Yes                                         |
| `manuals`, `it`, `people` | Employees   | No                                          |

It also receives documents: supplier invoices, customer emails, letters and job postings. The 18 samples in [content/eval/documents](../../content/eval/documents) are made up.

## What it asked for

No meeting or contract is on file. These are the needs that the course's tasks state:

- Answers to employees' questions, with the document they came from.
- Replies to customers that a support agent can send after a check.
- Requests filed from messages, calls and documents without retyping them.
- Research on a request that would take a person an hour of reading.

## What it was promised

- **A limit, amount or deadline always comes from a document.** If none covers the question, WorkBot says so and names the team to ask.
- **Customer replies use only `faq` and `policies`.** See [D7](../architecture/decisions.md#d7-customer-facing-agents-read-only-faq-and-policies).
- **A person decides on a doubtful document in the inbox.** See [D9](../architecture/decisions.md#d9-a-person-decides-on-a-doubtful-document).
- **WorkBot never approves a refund.** Over $200 a support lead does, and over $1,000 finance does too, says the [refunds policy](../../content/knowledge/policies/refunds.md).
