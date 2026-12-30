import { MockLanguageModelV4 } from "ai/test";
import { describe, expect, test } from "vitest";

import { schemas, type Document } from "./document-model";
import { classify, toRequest } from "./documents";
import { NewRequestSchema } from "./request-model";

type Data<T extends Document["type"]> = Extract<Document, { type: T }>["data"];

const invoice = (data: Partial<Data<"invoice">> = {}): Document => ({
  type: "invoice",
  data: {
    vendor: "Acme Supplies Co.",
    vendorEmail: null,
    vendorPhone: null,
    number: "INV-4471",
    date: "2026-10-01",
    dueDate: "2026-10-31",
    currency: "USD",
    lines: [
      {
        description: "Packing tape",
        quantity: 40,
        unitPrice: 3.5,
        amount: 140,
      },
    ],
    subtotal: 1436.44,
    tax: 114.91,
    total: 1551.35,
    terms: "Net 30",
    ...data,
  },
});

const email = (data: Partial<Data<"email">> = {}): Document => ({
  type: "email",
  data: {
    from: "Dana Reyes <dana@example.com>",
    to: "orders@example.com",
    subject: "Order 2210 arrived damaged",
    intent: "complaint",
    actions: ["Send two replacement lamps."],
    urgency: "high",
    ...data,
  },
});

const letter = (data: Partial<Data<"letter">> = {}): Document => ({
  type: "letter",
  data: {
    from: "Omar Lindqvist",
    to: "Front desk",
    date: "2026-11-03",
    subject: "Visitor registration",
    summary: "Omar Lindqvist registers for a site visit.",
    fields: [{ name: "Badge", value: "Yes" }],
    requested: ["Prepare a visitor badge."],
    ...data,
  },
});

const job = (data: Partial<Data<"job">> = {}): Document => ({
  type: "job",
  data: {
    title: "Warehouse Associate",
    company: "Northwind Goods",
    location: "Tacoma, WA",
    salary: { min: 21, max: 24.5, currency: "USD", period: "hour" },
    requirements: ["Lift 20 kg"],
    responsibilities: ["Pick and pack orders"],
    workplace: "on-site",
    ...data,
  },
});

describe("toRequest", () => {
  test("files an invoice with finance", () => {
    const request = toRequest(invoice());
    expect(request).toMatchObject({
      title: "Pay Acme Supplies Co. invoice INV-4471, USD 1,551.35",
      team: "finance",
      priority: "medium",
    });
    expect(request.details).toContain("Due: 2026-10-31");
    expect(request.details).toContain("- Packing tape, USD 140.00");
  });

  test("files an email with operations, its urgency as the priority", () => {
    const request = toRequest(email());
    expect(request).toMatchObject({
      title: "Order 2210 arrived damaged",
      team: "operations",
      priority: "high",
    });
    expect(request.details).toContain("complaint");
    expect(request.details).toContain("- Send two replacement lamps.");
    expect(toRequest(email({ urgency: "low" })).priority).toBe("low");
  });

  test("files a letter with operations", () => {
    const request = toRequest(letter());
    expect(request).toMatchObject({
      title: "Visitor registration",
      team: "operations",
      priority: "medium",
    });
    expect(request.details).toContain("- Badge: Yes");
    expect(request.details).toContain("- Prepare a visitor badge.");
  });

  test("files a job posting with operations", () => {
    const request = toRequest(job());
    expect(request).toMatchObject({
      title: "Job posting: Warehouse Associate at Northwind Goods",
      team: "operations",
      priority: "medium",
    });
    expect(request.details).toContain("Pay: USD 21.00 to USD 24.50 per hour");
  });

  test("writes one figure when the pay isn't a range", () => {
    const salary = {
      min: 90_000,
      max: 90_000,
      currency: "EUR",
      period: "year" as const,
    };
    expect(toRequest(job({ salary })).details).toContain(
      "Pay: EUR 90,000.00 per year",
    );
  });

  test("leaves out what the document doesn't state", () => {
    const bare = invoice({
      number: null,
      date: null,
      dueDate: null,
      currency: null,
      lines: [],
      subtotal: null,
      tax: null,
      total: null,
      terms: null,
    });
    expect(toRequest(bare)).toMatchObject({
      title: "Pay Acme Supplies Co. invoice",
      details: "Invoice from Acme Supplies Co.",
    });
    expect(toRequest(invoice({ currency: null })).title).toBe(
      "Pay Acme Supplies Co. invoice INV-4471, 1,551.35",
    );
    expect(toRequest(email({ subject: null })).title).toBe(
      "Email from Dana Reyes <dana@example.com>",
    );
    expect(toRequest(email({ subject: " ", from: null })).title).toBe("Email");
    expect(toRequest(letter({ subject: null })).title).toBe(
      "Letter from Omar Lindqvist",
    );
    expect(toRequest(job({ company: null, salary: null })).title).toBe(
      "Job posting: Warehouse Associate",
    );
  });

  test("always gives a valid request, even from blank text", () => {
    const blank = [
      invoice({ vendor: "", number: "", total: null, lines: [] }),
      email({ from: "", to: "", subject: "", actions: [] }),
      letter({ from: "", subject: "", summary: "", fields: [], requested: [] }),
      job({ title: "", company: "", requirements: [], responsibilities: [] }),
    ];
    for (const document of blank) {
      expect(() => toRequest(document)).not.toThrow();
    }
  });

  test("shortens a long title to 120 characters", () => {
    const { title } = toRequest(email({ subject: "Damaged lamp ".repeat(20) }));
    expect(title.length).toBeLessThanOrEqual(120);
    expect(title).toMatch(/^Damaged lamp .*…$/);
  });

  test("shortens long details to 2,000 characters", () => {
    const request = toRequest(
      letter({ summary: "A long story. ".repeat(300) }),
    );
    expect(request.details.length).toBeLessThanOrEqual(2000);
    expect(request.details.endsWith("…")).toBe(true);
    expect(NewRequestSchema.safeParse(request).success).toBe(true);
  });
});

describe("schemas", () => {
  test("accept the records above", () => {
    for (const { type, data } of [invoice(), email(), letter(), job()]) {
      expect(schemas[type].safeParse(data).error).toBeUndefined();
    }
  });

  test("reject a date that isn't YYYY-MM-DD", () => {
    const { data } = invoice({ date: "October 1, 2026" });
    const result = schemas.invoice.safeParse(data);
    expect(result.error?.issues).toMatchObject([
      { path: ["date"], message: expect.stringContaining("YYYY-MM-DD") },
    ]);
  });
});

describe("classify", () => {
  /** A model that names this kind. */
  const naming = (type: string) =>
    new MockLanguageModelV4({
      doGenerate: {
        content: [
          {
            type: "text",
            text: JSON.stringify({
              data: { type },
              confidence: [{ field: "type", score: 0.9 }],
            }),
          },
        ],
        finishReason: { unified: "stop", raw: undefined },
        usage: {
          inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 },
          outputTokens: { total: 1, text: 1, reasoning: 0 },
        },
        warnings: [],
      },
    });
  const source = { kind: "text", text: "We are hiring" } as const;

  test.each(Object.keys(schemas))("returns %s", async (kind) => {
    expect(await classify(source, naming(kind))).toBe(kind);
  });

  test("sends the document and asks for one of the 4 kinds", async () => {
    const model = naming("job");
    await classify(source, model);
    const [{ prompt, responseFormat }] = model.doGenerateCalls;
    expect(prompt[1].content).toMatchObject([
      { type: "text", text: "We are hiring" },
    ]);
    expect(JSON.stringify(responseFormat)).toContain(
      JSON.stringify(Object.keys(schemas)),
    );
  });

  test("throws on a kind it doesn't know", async () => {
    await expect(classify(source, naming("poem"))).rejects.toThrow(
      "did not match schema",
    );
  });
});
