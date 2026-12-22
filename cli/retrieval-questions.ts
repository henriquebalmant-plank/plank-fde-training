// The 10 questions of `pnpm compare:retrieval`, with the answer and the
// sections (path#heading) that hold it. They come from the 15 candidates
// written with the documents, before anyone ran a search: the first 3 with one
// source, the first 3 on an exact code, and the first 4 that span sections or
// documents. Don't swap one because of how it came out.
export type RetrievalQuestion = {
  question: string;
  /** For marking the answers by hand; the models never see it. */
  expected: string;
  sources: string[];
};

export const QUESTIONS: RetrievalQuestion[] = [
  {
    question:
      "My scanner's screen won't respond to anything. Will I lose what I've scanned if I restart it?",
    expected:
      "No. A soft reset (side button and F1 for 10 seconds) keeps the unsent scans. If it freezes twice in one shift, tag it red and take another.",
    sources: ["manuals/handheld-scanner#Resetting a frozen scanner"],
  },
  {
    question:
      "I deleted a folder by accident about six weeks ago. Is it gone for good?",
    expected:
      "No. The bin keeps it for 30 days, and IT can then restore it from a backup for another 60, so ask IT.",
    sources: ["it/shared-drives#Recovering a deleted file"],
  },
  {
    question:
      "Can I bring a friend from work along when I talk to HR about being bullied?",
    expected:
      "Yes. A colleague can come to any meeting about a concern, take notes and ask for a break, but can't answer for you.",
    sources: ["people/raising-a-concern#Taking someone with you to a meeting"],
  },
  {
    question: "What does E-22 mean on the forklift?",
    expected: "The load is too heavy. Lower it and split the pallet.",
    sources: ["manuals/counterbalance-forklift#Forklift warning codes"],
  },
  {
    question: "The VPN says V-408 in my hotel room. What do I do?",
    expected: "The hotel's network blocks the VPN. Use your phone's hotspot.",
    sources: ["it/vpn#VPN error codes and fixes"],
  },
  {
    question:
      "Which part number do I order when the label printer runs out of ribbon?",
    expected: "RB-110. One ribbon lasts for about three rolls of labels.",
    sources: ["manuals/label-printer#Loading labels and ribbon"],
  },
  {
    question:
      "I sent back a drill because I didn't like it, and the box was open. What do I get back?",
    expected:
      "Account credit, not money: the price less 10% for the opened packaging. The return label costs $9. The policy lists the only reasons for a refund, and a change of mind isn't one.",
    sources: [
      "faq/returning-an-item#Money back or account credit",
      "faq/returning-an-item#What a return costs",
      "policies/refunds#Valid reasons",
    ],
  },
  {
    question:
      "You agreed to refund me $1,500 to my card. Who has to approve it, and when will I see the money?",
    expected:
      "A support lead and finance both approve it, because it is above $1,000. Issuing takes two business days plus up to three for the approvals, and then the bank needs 5 to 10 business days.",
    sources: [
      "policies/refunds#Approval limits",
      "faq/refund-timing#How long a refund takes",
      "faq/refund-timing#Why a larger refund takes longer",
    ],
  },
  {
    question: "I want to take a $700 course. Do I just pay and claim it back?",
    expected:
      "No. It fits the $1,200 yearly budget once your manager approves it in the HR tool, but anything above $500 needs a purchase request in WorkBot with one written quote. Don't pay it yourself.",
    sources: [
      "people/learning-budget#Paying for a course",
      "policies/procurement#Getting quotes",
      "policies/procurement#Approval",
    ],
  },
  {
    question:
      "My laptop was stolen from a café while I had a customer list open. Who do I tell, and how fast?",
    expected:
      "Tell IT within one hour, and post in the security channel straight away, because customer data was visible. Then change your password and report the theft to the police the same day.",
    sources: [
      "it/lost-or-stolen-devices#Telling the security team about exposed data",
      "it/lost-or-stolen-devices#Reporting a lost device within one hour",
      "policies/security#Reporting incidents",
    ],
  },
];
