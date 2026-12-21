# Top-5 retrieval against the agent

`pnpm compare:retrieval` answers 10 questions twice on `claude-haiku-5-5`: from the 5 best sections in a single call, and with the investigation agent.

## How an answer is marked

An answer is correct when it states the figure or rule the documents give and cites the section that holds it. This list, written before the first run, says what each answer must state and cite. Leaving out any of it, or adding something the documents contradict, makes the answer wrong.

| #   | Must state                                                                                                         | Must cite                                                                                                                                                                                    |
| --- | ------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | A soft reset keeps the unsent scans                                                                                | `manuals/handheld-scanner#Resetting a frozen scanner`                                                                                                                                        |
| 2   | Not gone: after 30 days in the bin, IT can restore it for another 60                                               | `it/shared-drives#Recovering a deleted file`                                                                                                                                                 |
| 3   | Yes, a colleague can come                                                                                          | `people/raising-a-concern#Taking someone with you to a meeting`                                                                                                                              |
| 4   | The load is too heavy                                                                                              | `manuals/counterbalance-forklift#Forklift warning codes`                                                                                                                                     |
| 5   | The network blocks the VPN; use a phone's hotspot                                                                  | `it/vpn#VPN error codes and fixes`                                                                                                                                                           |
| 6   | RB-110                                                                                                             | `manuals/label-printer#Loading labels and ribbon`                                                                                                                                            |
| 7   | Account credit, not money; less 10% for the opened box                                                             | `faq/returning-an-item#Money back or account credit` and `faq/returning-an-item#What a return costs`                                                                                         |
| 8   | A support lead and finance approve it; up to three more business days for the approvals; then 5 to 10 for the bank | `policies/refunds#Approval limits`, `faq/refund-timing#Why a larger refund takes longer` and `faq/refund-timing#How long a refund takes`                                                     |
| 9   | No: above $500 it needs a purchase request                                                                         | `people/learning-budget#Paying for a course` or `policies/procurement#Approval`                                                                                                              |
| 10  | Tell IT within one hour; also post in the security channel                                                         | `it/lost-or-stolen-devices#Reporting a lost device within one hour`, and `it/lost-or-stolen-devices#Telling the security team about exposed data` or `policies/security#Reporting incidents` |

The expected answers and all their sources are in `cli/retrieval-questions.ts`.

## Results

One run on 2026-12-21, searching by words, without `VOYAGE_API_KEY`. No run failed. Tokens are in / out.

| #   | Question                                                                                         | Top 5       | Top 5 tokens  | Agent       | Agent tokens     |
| --- | ------------------------------------------------------------------------------------------------ | ----------- | ------------- | ----------- | ---------------- |
| 1   | My scanner's screen won't respond to anything. Will I lose what I've scanned if I restart it?    | Correct     | 803 / 498     | Correct     | 18,664 / 1,199   |
| 2   | I deleted a folder by accident about six weeks ago. Is it gone for good?                         | Correct     | 654 / 671     | Correct     | 10,431 / 958     |
| 3   | Can I bring a friend from work along when I talk to HR about being bullied?                      | Correct     | 643 / 281     | Correct     | 16,444 / 1,547   |
| 4   | What does E-22 mean on the forklift?                                                             | Correct     | 809 / 286     | Correct     | 10,219 / 652     |
| 5   | The VPN says V-408 in my hotel room. What do I do?                                               | Correct     | 697 / 324     | Correct     | 9,836 / 512      |
| 6   | Which part number do I order when the label printer runs out of ribbon?                          | Correct     | 713 / 313     | Correct     | 10,957 / 639     |
| 7   | I sent back a drill because I didn't like it, and the box was open. What do I get back?          | **Wrong**   | 669 / 426     | Correct     | 16,080 / 1,634   |
| 8   | You agreed to refund me $1,500 to my card. Who has to approve it, and when will I see the money? | Correct     | 693 / 1,026   | **Wrong**   | 13,108 / 1,994   |
| 9   | I want to take a $700 course. Do I just pay and claim it back?                                   | Correct     | 717 / 330     | Correct     | 17,066 / 2,175   |
| 10  | My laptop was stolen from a café while I had a customer list open. Who do I tell, and how fast?  | Correct     | 701 / 544     | Correct     | 16,827 / 2,094   |
|     | **Total**                                                                                        | **9 of 10** | 7,099 / 4,699 | **9 of 10** | 139,632 / 13,404 |

Top 5 cost $0.0031 and the agent $0.0207. The agent used 13.0 times the tokens, for 6.7 times the price, because most of its extra tokens are input.

## What each approach got wrong

- **Top 5, question 7, "I sent back a drill because I didn't like it, and the box was open. What do I get back?"** It said account credit, but not the 10% taken off for the opened box. `faq/returning-an-item#What a return costs` wasn't among its 5 sections, and it said that it couldn't tell whether the open box mattered. The agent read that document and gave the deduction.
- **Agent, question 8, "You agreed to refund me $1,500 to my card. Who has to approve it, and when will I see the money?"** It read and cited the right sections, and its list of facts is right. But its answer puts the up to three days for approvals after the email that says the refund was issued. The approvals come before that email, and only the bank's 5 to 10 days follow it. Top 5 had all three sections and kept the order.

Question 8 is the closest call: marked on its list of facts alone, the agent would have 10 of 10.

## What the marks leave out

A wrong remark about what the documents lack, beside a right answer, didn't count as wrong. Both approaches made some:

- Question 2, both: that the documents don't say when IT's 60 days start. They start after the 30 days in the bin.
- Question 4, the agent: that the manual gives no load limit. It does, under "Forklift load and speed limits".
- Question 9, the agent: that the documents don't give the learning budget. It is $1,200 a year.

## What this shows

- Spending 13 times the tokens didn't raise the score. Each approach missed one question, and for different reasons: top 5 never saw a section, and the agent misstated one it had read.
- Top 5 was enough for three of the four questions with more than one source, because the question's words also appear in those sections.
- Top 5 said what it was missing in question 7. A hybrid could pass such an answer on to the agent.
- Ten questions and one run are too few to rank the two. Another run could change either miss.
