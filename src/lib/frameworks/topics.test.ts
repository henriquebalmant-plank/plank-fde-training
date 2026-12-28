import { expect, test } from "vitest";

import topics from "../../../content/eval/topics.json";
import { query as db } from "../db";
import { find } from "../knowledge";

/** The documents that together answer each question. */
const ANSWERS: Record<string, string[]> = {
  refunds: ["policies/refunds", "faq/refund-timing"],
  shipping: ["faq/delivery-options"],
  "damaged-orders": ["faq/damaged-or-missing-items"],
  "late-invoices": ["faq/paying-an-invoice"],
  "new-vendors": ["policies/procurement"],
};

test("there are 5 topics, with ids that can name a file", () => {
  expect(topics.map(({ id }) => id)).toEqual(Object.keys(ANSWERS));
  for (const { id } of topics) expect(id).toMatch(/^[a-z]+(-[a-z]+)*$/);
});

test.each(topics)("the knowledge base answers $id", async (topic) => {
  const { matches } = await find(db, topic.question, { limit: 5 });
  const found = matches.map(({ path }) => path);
  expect(found).toEqual(expect.arrayContaining(ANSWERS[topic.id]));
});
