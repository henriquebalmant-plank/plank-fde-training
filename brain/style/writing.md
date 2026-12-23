# Writing style

For WorkBot's answers, its pages, the documents and this repository. The assistant's own rules are in [system-prompt.ts](../../src/lib/system-prompt.ts).

- **Lead with the answer.** Then the reason or the source. Leave out introductions and offers to do more.
- **Plain words, short sentences.** A reader new to the subject should understand a page on the first read.
- **Exact figures.** Give the amount, date or limit, and its source. Never write "about" for a number you can look up.
- **Say what isn't known.** A gap stated plainly is better than a guess.
- **Sentence case** in headings, buttons and titles.
- **Buttons say what happens:** "Approve", "Investigate", "New request".
- **Errors say what went wrong and what to do next,** without codes or blame.
- **Headings stand on their own** in the knowledge base, because search returns them: "Resetting a frozen scanner", not "Reset".
- **Made-up names only.** No real companies, people, addresses or phone numbers in documents, samples or tests.

Avoid sales words, exclamation marks, emoji, and lists for anything but steps or items.

## Commits and pull requests

- The title says what the change does, in the imperative, with the ticket: "Rate limit the chat (WB-114)".
- The body says why, and what a reader of the diff would miss.
- When an agent did the work, the body names the CLI, its version, the model, the time it took and the brief it came from. The code never mentions a tool, a session or a ticket.
