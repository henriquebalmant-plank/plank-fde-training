import { MockLanguageModelV4 } from "ai/test";
import { beforeEach, describe, expect, test } from "vitest";

import { query } from "./db";
import {
  asking,
  chatCandidates,
  extractCandidates,
  isLocal,
  PAIRS,
  parseFlags,
  slug,
  triageCandidates,
  trim,
} from "./eval-generate";

/** A model that gives these values as JSON, one per call. */
const replying = (...values: unknown[]) =>
  new MockLanguageModelV4({
    modelId: "claude-haiku-5-5",
    doGenerate: values.map((value) => ({
      content: [{ type: "text", text: JSON.stringify(value) }],
      finishReason: { unified: "stop", raw: undefined },
      usage: {
        inputTokens: {
          total: 10_000,
          noCache: 10_000,
          cacheRead: 0,
          cacheWrite: 0,
        },
        outputTokens: { total: 1000, text: 1000, reasoning: 0 },
      },
      warnings: [],
    })),
  });

const invoice = {
  vendor: "Tarn & Loft Ltd",
  vendorEmail: null,
  vendorPhone: null,
  number: "TL-1",
  date: "2026-11-02",
  dueDate: null,
  currency: "USD",
  lines: [{ description: "Rope", quantity: 2, unitPrice: 5, amount: 10 }],
  subtotal: 10,
  tax: 1,
  total: 11,
  terms: "Net 30",
};

describe("isLocal", () => {
  test.each([
    [undefined],
    [""],
    ["memory://"],
    ["postgres://localhost:5432/workbot"],
    ["postgresql://me:secret@127.0.0.1/workbot"],
    ["postgres://[::1]:5432/workbot"],
  ])("accepts %s", (url) => {
    expect(isLocal(url)).toBe(true);
  });

  test.each([
    ["postgres://me:secret@db.example.com/workbot"],
    ["postgres://localhost.example.com/workbot"],
    ["postgres://localhost@db.example.com/workbot"],
    ["postgres://localhost,db.example.com/workbot"],
    // postgres.js connects to ?host=, not to the host before it.
    ["postgres://localhost/workbot?host=db.example.com"],
    ["postgres:///workbot"],
  ])("refuses %s", (url) => {
    expect(isLocal(url)).toBe(false);
  });
});

test("parseFlags needs a task and a count from 1 to 50", () => {
  expect(parseFlags(["--task", "chat", "--count", "12"])).toEqual({
    task: "chat",
    count: 12,
  });
  expect(() => parseFlags(["--count", "12"])).toThrow("--task");
  expect(() => parseFlags(["--task", "chat"])).toThrow("--count");
  expect(() => parseFlags(["--task", "chat", "--count", "51"])).toThrow(
    "--count",
  );
});

test("slug makes an id the cases accept", () => {
  expect(slug("Pay Acme invoice #4471, USD 1,551.35 now please")).toBe(
    "pay-acme-invoice-usd-now",
  );
  expect(slug("48213")).toBe("untitled");
});

test("chat writes one case per document, faq first", async () => {
  const written = {
    topic: "Bulk discount",
    question: "How much off?",
    criteria: "Says 5%.",
    mustNotContain: ["8% off"],
  };
  const model = replying(written, written);
  const ask = asking(model);

  const cases = await chatCandidates(2, ask);

  expect(cases.map(({ document }) => document)).toEqual([
    "faq/bulk-orders-and-quotes",
    "faq/changing-or-cancelling-an-order",
  ]);
  expect(cases[0]).toMatchObject({
    id: "bulk-discount",
    kind: "answer",
    mustCall: [],
    source: "synthetic",
    smoke: false,
  });
  expect(JSON.stringify(model.doGenerateCalls[0].prompt)).toContain(
    "Discounts on large orders",
  );
  // Haiku: $0.10 and $0.50 per million tokens.
  expect(ask.spent()).toBe("2 model calls, $0.0030");
});

describe("triage", () => {
  beforeEach(async () => {
    await query("delete from requests");
  });

  test("gives the newest requests with a body, then as many messages", async () => {
    await query(
      `insert into requests (title, details, team, priority, created_at) values
         ('Oldest', 'Left out by the count', 'people', 'low', now() - interval '3 days'),
         ('Broken dock light', 'The light is out.', 'operations', 'medium', now() - interval '2 days'),
         ('New logo', 'We need a logo.', 'design', 'low', now() - interval '1 day'),
         ('No body', ' ', 'design', 'low', now())`,
    );
    const messages = ["one", "two"].map((topic) => ({ topic, message: topic }));
    const model = replying({ messages });

    const cases = await triageCandidates(2, asking(model), query);

    expect(cases).toEqual([
      {
        id: "new-logo",
        message: "We need a logo.",
        team: "design",
        priority: "low",
        source: "trace",
        smoke: false,
      },
      expect.objectContaining({ id: "broken-dock-light", source: "trace" }),
      expect.objectContaining({ id: "one", ...PAIRS[0], source: "synthetic" }),
      expect.objectContaining({ id: "two", ...PAIRS[1], source: "synthetic" }),
    ]);
    // What people wrote stays on this machine.
    expect(JSON.stringify(model.doGenerateCalls)).not.toContain("logo");
  });

  test("refuses a list that doesn't match the teams and priorities", async () => {
    const model = replying({ messages: [] });
    await expect(triageCandidates(1, asking(model), query)).rejects.toThrow(
      "Asked for 1 messages and got 0",
    );
  });

  test("covers design and people at every priority, and urgent everywhere", () => {
    expect(PAIRS).toHaveLength(11);
    expect(PAIRS.filter(({ team }) => team === "design")).toHaveLength(4);
    expect(PAIRS.filter(({ team }) => team === "people")).toHaveLength(4);
    expect(PAIRS.filter(({ priority }) => priority === "urgent")).toHaveLength(
      5,
    );
  });
});

describe("extract", () => {
  test("numbers each kind after the documents there are", async () => {
    const email = {
      from: "Ana",
      to: null,
      subject: "Hello",
      intent: "question",
      actions: [],
      urgency: "low",
    };
    const model = replying(
      { title: "Rope & chain", document: "<h1>Hi</h1>", record: invoice },
      { title: "Hello", document: "From: Ana", record: email },
    );

    const [first, second] = await extractCandidates(2, asking(model), [
      "expected.json",
      "invoice-1.html",
      "invoice-2.html",
    ]);

    expect(first.file).toBe("invoice-3.html");
    expect(first.text).toContain("<title>Rope &amp; chain</title>");
    expect(second).toEqual({
      file: "email-1.txt",
      text: "From: Ana\n",
      expected: {
        kind: "email",
        fields: {
          from: "Ana",
          subject: "Hello",
          intent: "question",
          urgency: "low",
        },
        source: "synthetic",
        smoke: false,
      },
    });
    // The second call knows what the first one wrote.
    expect(JSON.stringify(model.doGenerateCalls[1].prompt)).toContain(
      "Rope & chain",
    );
  });

  test("trim keeps the fields the cases compare, without the empty ones", () => {
    expect(trim("invoice", invoice)).toEqual({
      vendor: "Tarn & Loft Ltd",
      number: "TL-1",
      date: "2026-11-02",
      currency: "USD",
      lines: [{ quantity: 2, unitPrice: 5, amount: 10 }],
      subtotal: 10,
      tax: 1,
      total: 11,
    });
  });
});
